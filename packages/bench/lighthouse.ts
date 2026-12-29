/**
 * Lighthouse scores for a list of pages, on phone and desktop, as a Markdown table of medians.
 *
 *   bun run bench:lighthouse --base https://example.com / /pricing /sign-in
 *   ... --runs 5 --only mobile --out <dir>     more runs, one form factor, keep the raw reports
 *
 * Each run starts a fresh browser with a temporary profile (Lighthouse's own launcher). It uses the
 * installed Chrome; set CHROME_PATH for another build. Pages run one at a time, because a busy
 * machine lowers the scores: read the perf range next to the median before calling a change a gain.
 * Every run is a real visit to the target, so against production it counts in its page analytics.
 */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import type { Result } from "lighthouse";
import {
  failingAudits,
  FORM_FACTORS,
  summarize,
  tableRow,
  TABLE_HEAD,
  unscored,
} from "./lighthouse-score";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: "string" },
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    out: { type: "string" },
  },
});
const runs = Number(values.runs);
const formFactors = FORM_FACTORS.filter((f) => !values.only || f === values.only);
if (!values.base || positionals.length === 0 || !(runs >= 1) || formFactors.length === 0) {
  console.error(
    "usage: lighthouse.ts --base <url> [--runs 3] [--only mobile|desktop] [--out <dir>] <path>...",
  );
  process.exit(2);
}

const lighthouseBin = resolve(import.meta.dirname, "node_modules/.bin/lighthouse");
const out = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), "lighthouse-"));
mkdirSync(out, { recursive: true });

async function audit(url: string, form: (typeof FORM_FACTORS)[number], file: string) {
  await promisify(execFile)(lighthouseBin, [
    url,
    "--quiet",
    "--no-enable-error-reporting",
    "--chrome-flags=--headless",
    "--only-categories=performance,accessibility,best-practices,seo",
    "--output=json",
    `--output-path=${file}`,
    ...(form === "desktop" ? ["--preset=desktop"] : []),
  ]);
  return JSON.parse(readFileSync(file, "utf8")) as Result;
}

const failing: string[] = [];
let errors = 0;
console.log(TABLE_HEAD);
for (const path of positionals) {
  const url = new URL(path, values.base).toString();
  // Wakes the function and the CDN edge, so the first run isn't a cold start.
  await fetch(url).then((r) => r.arrayBuffer());
  for (const form of formFactors) {
    const results: Result[] = [];
    for (let run = 1; run <= runs; run++) {
      const slug = path.replace(/^\/|\/$/g, "").replaceAll("/", "_") || "home";
      try {
        const result = await audit(url, form, join(out, `${slug}-${form}-${run}.json`));
        const broken = result.runtimeError?.message ?? unscored(result);
        if (broken) throw new Error(broken);
        results.push(result);
      } catch (error) {
        errors++;
        console.error(`${path} ${form} run ${run}: ${error instanceof Error ? error.message : ""}`);
      }
    }
    if (results.length === 0) continue;
    console.log(tableRow(path, form, summarize(results)));
    for (const line of failingAudits(results)) failing.push(`- ${path} ${form}: ${line}`);
  }
}
if (failing.length > 0) console.log(`\nAudits that cost points:\n${failing.join("\n")}`);
if (values.out) console.log(`\nReports: ${out}`);
else rmSync(out, { recursive: true, force: true });
if (errors > 0) process.exit(1);
