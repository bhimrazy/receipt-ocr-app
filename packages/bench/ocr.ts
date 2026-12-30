// OCR accuracy, latency and cost benchmark.
//   bun run bench:ocr [--models google:gemini-3.8-flash,anthropic:claude-haiku-5-5,...]
//     [--fixtures fixtures] [--prep none,app,long:1568,short:1000] [--only id,id]
//     [--concurrency 2] [--prompt v1|v2|v3|v4-short|v4-nepal] [--effort low,medium] [--set all|tune|holdout] [--dry-run]
//     [--repeat 1] [--out results] [--tag name] [--timeout 45000] [--interval 0] [--unlisted] [--schema-mode full|no-array-bounds|no-bounds]
//     [--ocr-hint] [--labels hand-labels.json]
// --prep takes image steps before the sizing, e.g. crop-hand+app, crop-detect+app, enhance+app (see prep.ts).
// crop-hand and upright read hand labels (`corners`, `rotation`) from `--labels <file.json>` keyed by fixture id,
// else from each truth's optional `_meta`.
// --ocr-hint runs the on-device OCR (packages/ocr-local, free) on each prepared image and sends its lines
// after the image; `hint-check.ts` measures that OCR's bill-number reading first.
// --repeat calls every fixture N times; with N > 1 the summary adds how often the calls agree, per field.
// --timeout is the per-call budget in ms (the library default is 45000; the app gives a chain step 50000).
// --interval is the minimum gap in ms between call starts across all workers, to stay under a free tier's
// requests-per-minute limit (e.g. 7000 for 10 RPM with headroom).
// --unlisted also takes a provider model that is not in OCR_MODELS (e.g. a free-tier model being evaluated); it has
// no price or effort entry, so its cost is n/a and --effort skips it.
// --unlisted also takes `local:<name>`: an OpenAI-compatible server at --base-url (default http://127.0.0.1:8080/v1,
// e.g. llama-server), which gets the receipt schema as response_format json_schema. Local calls cost $0.
// --schema-mode overrides the registry's schema mode, e.g. for an unlisted model that refuses bounds.
// --no-cache sends Claude requests without the prompt-cache breakpoint (the uncached arm of an A/B).
// --out writes the results elsewhere (a private folder); --tag goes into the file names so same-day runs don't overwrite.
// --set tune|holdout picks the frozen split in split.ts (default all). Never read holdout misses while editing the prompt.
// --effort runs every model once per level it supports (a model without that level is skipped);
// without it each runs at its default. Rows read `model@level`.
// Needs each chosen provider's key (GOOGLE_GENERATIVE_AI_API_KEY, ANTHROPIC_API_KEY, GROQ_API_KEY, OPENAI_API_KEY); --dry-run needs none
// and calls nothing. Fixtures: <id>.{png,jpg,jpeg,webp,pdf} + <id>.json (ground truth); images without one
// are skipped. Every model runs on every prep mode; images are prepared in memory, sources never change.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createOpenAI } from "@ai-sdk/openai";
import {
  costOf,
  extractReceipt,
  extractWith,
  OCR_PROVIDERS,
  OcrCallError,
  ocrModel,
  priceAt,
  PROMPT_VERSION,
  PROMPT_VERSIONS,
  type ExtractionUsage,
  type ModelId,
  type PromptVersion,
} from "@receipt-ocr/ai";
import { localReader } from "./ocr-hint";
import {
  imageTokens,
  parsePrep,
  prepare,
  prepLabel,
  handLabels,
  type HandLabel,
  type Prepared,
  type PrepSpec,
  type PrepSteps,
} from "./prep";
import {
  agreement,
  AMOUNT_FIELDS,
  EXACT_FIELDS,
  IDENTIFIER_FIELDS,
  keyedFields,
  percentile,
  scoreReceipt,
  storedPrediction,
  summarizeFields,
  valueFlags,
  type Predicted,
  type Receipt,
  type ValueFlags,
} from "./score";
import { inSet, SETS, type FixtureSet } from "./split";

const root = import.meta.dirname;
const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

type Fixture = { id: string; file: string };
type Run = {
  fixture: string;
  /** 0-based call number under --repeat. */
  repeat: number;
  prep: string;
  /** False when the prep mode didn't apply (a PDF is always sent as is). */
  prepApplied: boolean;
  /** What each image step did, e.g. whether crop-detect found an outline. */
  prepSteps: PrepSteps;
  /** Lines of on-device OCR text sent with the image, under --ocr-hint. */
  ocrHintLines?: number;
  bytesSent: number;
  mediaTypeSent: string;
  width: number | null;
  height: number | null;
  ok: boolean;
  timeout: boolean;
  ms: number;
  usage: ExtractionUsage | null;
  /** Micro-USD from the model registry's price table; null when unknown. */
  costMicroUsd: number | null;
  scores: Record<string, number>;
  /** Every field the key scores, so a failed call counts as wrong on each. */
  keyed: string[];
  flags: Record<string, ValueFlags>;
  /** The model's extraction, to inspect misses. The raw file is gitignored. */
  got?: Predicted;
  error?: string;
};

// The single call into packages/ai. Bare model names default to the Google provider.
const modelId = (model: string) => (model.includes(":") ? model : `google:${model}`) as ModelId;
const providerOf = (model: string) =>
  ocrModel(modelId(model))?.provider ?? modelId(model).split(":")[0]!;

const keyEnvOf = (model: string) =>
  OCR_PROVIDERS.find((p) => p.id === providerOf(model))?.keyEnv ?? null;

const LOCAL = "local:";
const baseUrl = () => arg("base-url", "http://127.0.0.1:8080/v1");

// Scored as the app stores it: the date resolved against the fixture's upload day (`_meta.uploadDay`, else today).
async function extract(
  model: string,
  sent: Prepared,
  uploadDay: string,
  effort?: string,
  ocrText?: string,
) {
  if (model.startsWith(LOCAL)) {
    const server = createOpenAI({ baseURL: baseUrl(), apiKey: "local" });
    const { extraction, usage } = await extractWith(server.chat(model.slice(LOCAL.length)), {
      file: { data: sent.data, mediaType: sent.mediaType },
      promptVersion,
      ...(timeoutMs ? { timeoutMs } : {}),
      maxRetries: 0,
      ...(schemaMode ? { schemaMode } : {}),
      ...(ocrText ? { ocrText } : {}),
    });
    return { got: storedPrediction(extraction, uploadDay), usage };
  }
  const keys = Object.fromEntries(
    OCR_PROVIDERS.flatMap((p) => (p.keyEnv ? [[p.id, process.env[p.keyEnv]]] : [])),
  );
  const { extraction, usage } = await extractReceipt({
    model: modelId(model),
    file: { data: sent.data, mediaType: sent.mediaType },
    keys,
    promptVersion,
    effort,
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(schemaMode ? { schemaMode } : {}),
    ...(ocrText ? { ocrText } : {}),
    ...(noCache ? { promptCache: false } : {}),
  });
  return { got: storedPrediction(extraction, uploadDay), usage };
}

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

const repeats = Math.max(1, Math.floor(Number(arg("repeat", "1"))) || 1);
const outDir = path.resolve(arg("out", path.join(root, "results")));
const tag = arg("tag", "");
const timeoutMs = Number(arg("timeout", "0")) || undefined;
const unlisted = process.argv.includes("--unlisted");
const ocrHint = process.argv.includes("--ocr-hint");
const noCache = process.argv.includes("--no-cache");
const SCHEMA_MODES = ["full", "no-array-bounds", "no-bounds"] as const;
const schemaMode = (arg("schema-mode", "") || undefined) as
  (typeof SCHEMA_MODES)[number] | undefined;
if (schemaMode && !SCHEMA_MODES.includes(schemaMode)) {
  console.error(`unknown --schema-mode "${schemaMode}" (one of ${SCHEMA_MODES.join(", ")})`);
  process.exit(2);
}
const intervalMs = Math.max(0, Number(arg("interval", "0")) || 0);
let nextStart = 0;
// Reserves the next start slot before waiting, so concurrent workers never share one.
async function pace() {
  if (!intervalMs) return;
  const now = Date.now();
  const at = Math.max(now, nextStart);
  nextStart = at + intervalMs;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}
const only = arg("only", "").split(",").filter(Boolean);
const concurrency = Math.max(1, Number(arg("concurrency", "2")) || 2);
const dryRun = process.argv.includes("--dry-run");
const promptVersion = arg("prompt", PROMPT_VERSION) as PromptVersion;
if (!PROMPT_VERSIONS.includes(promptVersion)) {
  console.error(`unknown prompt "${promptVersion}" (one of ${PROMPT_VERSIONS.join(", ")})`);
  process.exit(2);
}
const fixtureSet = arg("set", "all") as FixtureSet;
if (!SETS.includes(fixtureSet)) {
  console.error(`unknown set "${fixtureSet}" (one of ${SETS.join(", ")})`);
  process.exit(2);
}
const efforts = arg("effort", "").split(",").filter(Boolean);
const fixtureDir = path.resolve(arg("fixtures", path.join(root, "fixtures")));
// Names the result files, so runs over different sets don't overwrite each other.
const setName = path.basename(fixtureDir) + (fixtureSet === "all" ? "" : `-${fixtureSet}`);
const preps: PrepSpec[] = arg("prep", "none").split(",").filter(Boolean).map(parsePrep);
const models = arg("models", "google:gemini-3.8-flash")
  .split(",")
  .map((spec) => {
    // Allowlisted models only (their prices cost the run), unless --unlisted names a provider we hold a key for.
    const known =
      spec.startsWith(LOCAL) ||
      OCR_PROVIDERS.some((p) => p.keyEnv && modelId(spec).startsWith(`${p.id}:`));
    if (spec === "fixture" || (!ocrModel(modelId(spec)) && !(unlisted && known))) {
      throw new Error(`unknown model "${spec}" (see OCR_MODELS in packages/ai/src/models.ts)`);
    }
    return spec;
  });

// One entry per model and effort. A level a model doesn't take is skipped, not sent: the API would 400.
type Entry = { model: string; effort: string | undefined; label: string };
const levels: (string | undefined)[] = efforts.length ? efforts : [undefined];
const entries: Entry[] = models.flatMap((model) =>
  levels.flatMap((effort): Entry[] => {
    if (effort === undefined) return [{ model, effort, label: model }];
    if (ocrModel(modelId(model))?.effort?.values.includes(effort)) {
      return [{ model, effort, label: `${model}@${effort}` }];
    }
    console.error(`skipping ${model}: no effort "${effort}"`);
    return [];
  }),
);
if (entries.length === 0) {
  console.error("no model supports any of the --effort levels");
  process.exit(2);
}

const missingKeys = [...new Set(models.map(keyEnvOf))].filter(
  (env): env is string => env !== null && !process.env[env],
);
if (!dryRun && missingKeys.length > 0) {
  console.error(
    `bench:ocr needs ${missingKeys.join(", ")} (real provider calls, billed to you). --dry-run estimates the cost without calling.`,
  );
  process.exit(2);
}

if (!existsSync(fixtureDir)) {
  console.error(`no fixture directory at ${fixtureDir}`);
  process.exit(2);
}
const fixtures: Fixture[] = readdirSync(fixtureDir)
  .filter((file) => MIME[path.extname(file).toLowerCase()])
  .map((file) => ({ id: path.basename(file, path.extname(file)), file }))
  // Ground truth is required; the load test's receipt has none.
  .filter(({ id }) => existsSync(path.join(fixtureDir, `${id}.json`)))
  .filter(({ id }) => only.length === 0 || only.includes(id))
  .filter(({ id }) => inSet(id, fixtureSet))
  .sort((a, b) => a.id.localeCompare(b.id));
if (fixtures.length === 0) {
  console.error(`no fixtures with ground truth in ${fixtureDir}`);
  process.exit(2);
}

const truthOf = (id: string) =>
  JSON.parse(readFileSync(path.join(fixtureDir, `${id}.json`), "utf8")) as Receipt & {
    _meta?: { uploadDay?: string } & HandLabel;
  };
const today = new Date().toISOString().slice(0, 10);

// Every fixture under every prep mode, once, shared by all models; with --ocr-hint, its OCR text too.
const prepared = new Map<string, Prepared>();
const hints = new Map<string, string[]>();
const read = ocrHint ? await localReader() : null;
const labelOf = handLabels(arg("labels", "") || undefined);
for (const spec of preps) {
  for (const { id, file } of fixtures) {
    const bytes = new Uint8Array(readFileSync(path.join(fixtureDir, file)));
    const mediaType = MIME[path.extname(file).toLowerCase()]!;
    const key = `${prepLabel(spec)}|${id}`;
    const sent = await prepare(bytes, mediaType, spec, labelOf(id, truthOf(id)._meta));
    prepared.set(key, sent);
    if (read && sent.width !== null) hints.set(key, await read(sent.data));
  }
}
const hintText = (key: string) => hints.get(key)?.join("\n") || undefined;
// Under --ocr-hint the prep column and file names say so, so hinted and plain runs sit side by side.
const variantOf = (prep: string) => (ocrHint ? `${prep}+ocr-hint` : prep);

async function runOne(
  model: string,
  effort: string | undefined,
  prep: string,
  { id }: Fixture,
  repeat: number,
): Promise<Run> {
  const sent = prepared.get(`${prep}|${id}`)!;
  const ocrText = hintText(`${prep}|${id}`);
  const base = {
    fixture: id,
    repeat,
    prep: variantOf(prep),
    prepApplied: sent.applied,
    prepSteps: sent.steps,
    ...(ocrHint ? { ocrHintLines: hints.get(`${prep}|${id}`)?.length ?? 0 } : {}),
    bytesSent: sent.data.byteLength,
    mediaTypeSent: sent.mediaType,
    width: sent.width,
    height: sent.height,
  };
  const started = performance.now();
  const truth = truthOf(id);
  const keyed = keyedFields(truth);
  try {
    const { got, usage } = await extract(
      model,
      sent,
      truth._meta?.uploadDay ?? today,
      effort,
      ocrText,
    );
    return {
      ...base,
      ok: true,
      timeout: false,
      ms: performance.now() - started,
      usage,
      costMicroUsd: model.startsWith(LOCAL)
        ? 0
        : costOf(modelId(model), usage, new Date()).microUsd,
      scores: scoreReceipt(truth, got),
      keyed,
      flags: valueFlags(truth, got),
      got,
    };
  } catch (error) {
    // The message is the failure kind only, never the model's output.
    const usage = error instanceof OcrCallError ? error.usage : null;
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      ok: false,
      timeout: error instanceof OcrCallError && error.kind === "timeout",
      ms: performance.now() - started,
      usage,
      costMicroUsd: model.startsWith(LOCAL)
        ? 0
        : costOf(modelId(model), usage, new Date()).microUsd,
      scores: {},
      keyed,
      flags: {},
      error: message.slice(0, 300),
    };
  }
}

async function runModel(model: string, effort: string | undefined, prep: string) {
  const runs: Run[] = [];
  const queue = Array.from({ length: repeats }, (_, r) => fixtures.map((f) => ({ f, r }))).flat();
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      await pace();
      runs.push(await runOne(model, effort, prep, job.f, job.r));
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return runs.sort((a, b) => a.fixture.localeCompare(b.fixture) || a.repeat - b.repeat);
}

const priceFrom = (model: string) => {
  const entry = ocrModel(modelId(model));
  return (entry && priceAt(entry, new Date())?.from) ?? null;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const pct = (n: number) => (Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(0)}%`);
const sec = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(1)}s`);
const kb = (bytes: number) => (Number.isNaN(bytes) ? "n/a" : `${Math.round(bytes / 1024)} KB`);
const mp = (sent: { width: number | null; height: number | null }[]) => {
  const sizes = sent.flatMap((s) => (s.width && s.height ? [(s.width * s.height) / 1e6] : []));
  return sizes.length ? `${mean(sizes).toFixed(2)} MP` : "n/a";
};
const safe = (s: string) => s.replace(/[^A-Za-z0-9.-]+/g, "_");

/**
 * A rough, generous estimate with no calls. Prompt + schema + structured-output overhead
 * ~2000 tokens for v1, ~3500 for v2 (its system prompt and field definitions), ~4400 for v3 (about 3,000 more
 * characters of rules and definitions), and v3 less 900 characters for v4-short or plus 1,100 for v4-nepal; the image
 * per `imageTokens` on the prepared size (1600 when unknown, e.g. a PDF page); output the ground truth's JSON at
 * ~3 characters a token plus 1000 thinking tokens. An OCR hint adds its text at ~3 characters a token plus 80 for
 * the wrapper.
 */
function printEstimate() {
  const FIXED_INPUT = { v1: 2000, v2: 3500, v3: 4400, "v4-short": 4200, "v4-nepal": 4700 }[
    promptVersion
  ];
  const THINKING = 1000;
  const now = new Date();
  const lines = [
    `Dry run: ${fixtures.length} fixtures in ${setName} x ${repeats} calls x ${entries.length} models x ${preps.length} prep modes, prompt ${promptVersion}, no calls made.`,
    "",
    "| model | prep | avg bytes | avg size | avg Claude image tokens | input tokens | output tokens | est. cost |",
    "|---|---|---|---|---|---|---|---|",
  ];
  let grand = 0;
  for (const { model, label } of entries) {
    for (const spec of preps) {
      const prep = prepLabel(spec);
      const sent = fixtures.map(({ id }) => prepared.get(`${prep}|${id}`)!);
      let input = 0;
      let output = 0;
      let micro = 0;
      fixtures.forEach(({ id }, i) => {
        const s = sent[i]!;
        const hint = hintText(`${prep}|${id}`);
        const inputTokens =
          FIXED_INPUT +
          (imageTokens(providerOf(model), s.width, s.height) ?? 1600) +
          (hint ? Math.ceil(hint.length / 3) + 80 : 0);
        const truth = readFileSync(path.join(fixtureDir, `${id}.json`), "utf8");
        const outputTokens = Math.ceil(truth.length / 3) + THINKING;
        input += inputTokens * repeats;
        output += outputTokens * repeats;
        const usage = {
          inputTokens,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens,
          reasoningTokens: THINKING,
        };
        micro += (costOf(modelId(model), usage, now).microUsd ?? 0) * repeats;
      });
      grand += micro;
      const bytes = kb(mean(sent.map((s) => s.data.byteLength)));
      // Claude's count (ceil(w/28) x ceil(h/28), capped) whatever the model, so variants compare on cost.
      const claude = mean(sent.map((s) => imageTokens("anthropic", s.width, s.height) ?? NaN));
      lines.push(
        `| ${label} | ${variantOf(prep)} | ${bytes} | ${mp(sent)} | ${Math.round(claude)} | ${input} | ${output} | $${(micro / 1e6).toFixed(4)} |`,
      );
    }
  }
  lines.push(`| total | | | | | | | $${(grand / 1e6).toFixed(4)} |`);
  const crops = cropSummary();
  if (crops.length) lines.push("", ...crops);
  console.log(lines.join("\n"));
}

/** How often each crop step cropped, and on what detection level. */
function cropSummary() {
  return preps.flatMap((spec) => {
    if (!spec.crop) return [];
    const prep = prepLabel(spec);
    const steps = fixtures.map(({ id }) => prepared.get(`${prep}|${id}`)!.steps.crop);
    const cropped = steps.filter((c) => c?.applied).length;
    const kinds = new Map<string, number>();
    for (const c of steps) {
      const kind = c?.detection
        ? `detect ${c.detection.level}`
        : c?.applied
          ? "hand"
          : "no corners";
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const counts = [...kinds].map(([kind, n]) => `${kind} ${n}`).join(", ");
    return [`${prep}: cropped ${cropped} of ${steps.length} (${counts}).`];
  });
}

if (dryRun) {
  printEstimate();
  process.exit(0);
}

const date = new Date().toISOString().slice(0, 10);
const runId = `${setName === "fixtures" ? date : `${date}-${safe(setName)}`}-prompt-${promptVersion}${tag ? `-${safe(tag)}` : ""}`;
mkdirSync(outDir, { recursive: true });
const fieldNames = [
  ...EXACT_FIELDS,
  ...IDENTIFIER_FIELDS,
  ...AMOUNT_FIELDS,
  "merchant",
  "reviewReasons",
  "itemsF1",
];
const md = [
  `# OCR benchmark ${date}`,
  "",
  `${fixtures.length} fixtures from \`${setName}\`, ${repeats} call${repeats > 1 ? "s" : ""} each, prompt ${promptVersion}, concurrency ${concurrency}, prep ${preps.map(prepLabel).join(", ")}.`,
  "",
  "Field columns are accuracy over all runs: a failed call counts as wrong on every keyed field. The detail tables below give n, the 95% Wilson interval, the figure over successful runs only, and made-up and dropped counts.",
  "",
  `| model | prep | ${fieldNames.join(" | ")} | p50 | p95 | cold | failed | timeouts | avg bytes | avg size | avg tokens in | tokens in/out | cost |`,
  `|${"---|".repeat(fieldNames.length + 12)}`,
];

const details: string[] = [];
for (const { model, effort, label } of entries) {
  for (const spec of preps) {
    const prep = prepLabel(spec);
    console.log(`running ${label}, prep ${prep}, on ${fixtures.length} fixtures x ${repeats}...`);
    const runs = await runModel(model, effort, prep);
    const okRuns = runs.filter((r) => r.ok);
    const latencies = okRuns.map((r) => r.ms);
    const fields = summarizeFields(runs);
    const tokens = runs.reduce(
      (t, r) => ({ i: t.i + (r.usage?.inputTokens ?? 0), o: t.o + (r.usage?.outputTokens ?? 0) }),
      { i: 0, o: 0 },
    );
    const avgIn = mean(
      okRuns.flatMap((r) => (r.usage?.inputTokens == null ? [] : [r.usage.inputTokens])),
    );
    const unpriced = runs.filter((r) => r.costMicroUsd === null).length;
    const micro = runs.reduce((sum, r) => sum + (r.costMicroUsd ?? 0), 0);
    const cost =
      unpriced === runs.length ? "n/a" : `$${(micro / 1e6).toFixed(4)}${unpriced ? "*" : ""}`;
    md.push(
      `| ${label} | ${variantOf(prep)} | ${fieldNames.map((f) => pct(fields[f]?.all ?? NaN)).join(" | ")} | ${sec(percentile(latencies, 50))} | ${sec(percentile(latencies, 95))} | ${sec(okRuns[0]?.ms ?? NaN)} | ${runs.length - okRuns.length}/${runs.length} | ${runs.filter((r) => r.timeout).length} | ${kb(mean(runs.map((r) => r.bytesSent)))} | ${mp(runs)} | ${Number.isNaN(avgIn) ? "n/a" : Math.round(avgIn)} | ${tokens.i}/${tokens.o} | ${cost} |`,
    );
    details.push(
      "",
      `### ${label}, prep ${variantOf(prep)}`,
      "",
      "| field | n | all runs | 95% interval | of successful | made up | dropped |",
      "|---|---|---|---|---|---|---|",
      ...fieldNames.flatMap((f) => {
        const s = fields[f];
        if (!s) return [];
        return [
          `| ${f} | ${s.n} | ${pct(s.all)} | ${pct(s.low)} to ${pct(s.high)} | ${pct(s.ofOk)} | ${s.madeUp} | ${s.dropped} |`,
        ];
      }),
    );
    if (repeats > 1) {
      const agree = agreement(runs);
      details.push(
        "",
        `Agreement across the ${repeats} calls: share of fixtures where every call gave the same value (failed calls count as disagreeing).`,
        "",
        "| field | fixtures | all calls agree |",
        "|---|---|---|",
        ...fieldNames.flatMap((f) =>
          agree[f] ? [`| ${f} | ${agree[f].n} | ${pct(agree[f].share)} |`] : [],
        ),
      );
    }
    const raw = path.join(outDir, `${runId}-${safe(label)}-${safe(variantOf(prep))}.json`);
    writeFileSync(
      raw,
      `${JSON.stringify({ date, set: setName, model, effort: effort ?? null, prep, ocrHint, promptVersion, repeats, priceFrom: priceFrom(model), runs }, null, 2)}\n`,
    );
    for (const r of runs.filter((r) => !r.ok)) console.error(`  ${r.fixture}: ${r.error}`);
  }
}

md.push(...details);
const crops = cropSummary();
if (crops.length) md.push("", ...crops);
md.push(
  "",
  "Prices: the model registry (packages/ai/src/models.ts), row in effect today. * = some calls reported no usage, so the cost is a lower bound. Cold = first finished call. Bytes and size are what was sent after prep; a PDF is always sent as is.",
);
const summary = path.join(outDir, `${runId}.md`);
writeFileSync(summary, `${md.join("\n")}\n`);
console.log(`\n${md.join("\n")}\nwrote ${path.relative(process.cwd(), summary)}`);
