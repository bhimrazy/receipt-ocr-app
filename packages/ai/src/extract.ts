import { createAnthropic, type AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createGroq, type GroqLanguageModelOptions } from "@ai-sdk/groq";
import { createOpenAI, type OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import {
  createProviderRegistry,
  generateText,
  NoObjectGeneratedError,
  Output,
  RetryError,
  type LanguageModel,
  type LanguageModelUsage,
} from "ai";
import { CLIENT_CACHE_MAX, configKey, LruCache } from "./client-cache";
import {
  classifyOcrError,
  OcrCallError,
  StopReasonError,
  stopReasonKind,
  UnsupportedFileError,
} from "./errors";
import { fixtureExtraction, fixtureLatencyMs } from "./fixture";
import { imageSize } from "./image-size";
import {
  effortFor,
  ocrModel,
  type ExtractionUsage,
  type OcrModel,
  type OcrProviderId,
} from "./models";
import { ocrHintText, PROMPT_VERSION, promptFor, type PromptVersion } from "./prompt";
import { receiptRequestSchema, type ReceiptExtraction } from "./schema";

/** Providers reached through the AI SDK registry; `fixture` is handled locally. */
type RegistryProviderId = Exclude<OcrProviderId, "fixture">;

type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

/** `provider:model`, e.g. `google:gemini-3.8-flash`, or `fixture` for the offline provider. */
export type ModelId = `${RegistryProviderId}:${string}` | "fixture";

export type ProviderKeys = Partial<Record<RegistryProviderId, string>>;

export type ExtractReceiptInput = {
  model: ModelId;
  file: { data: Uint8Array; mediaType: string };
  keys?: ProviderKeys;
  /** Wall-clock budget for the whole call, retries included. */
  timeoutMs?: number;
  /** Retries on transient provider errors within this one call. */
  maxRetries?: number;
  abortSignal?: AbortSignal;
  /** Defaults to `PROMPT_VERSION`; the benchmark passes an older one for an A/B. */
  promptVersion?: PromptVersion;
  /** Reasoning effort, one of the model's `effort.values`; unset or unsupported: the model's default. */
  effort?: string;
  /** Overrides the model's `schemaMode`; the benchmark sets it for a model not in the registry. */
  schemaMode?: OcrModel["schemaMode"];
  /** Another OCR engine's text for the same image, sent right after the file; benchmark only for now. */
  ocrText?: string;
  /** Claude only: false drops the prompt-cache breakpoint, for the benchmark's A/B. Default true. */
  promptCache?: boolean;
};

export type ExtractReceiptResult = {
  extraction: ReceiptExtraction;
  usage: ExtractionUsage;
  model: ModelId;
  /** The prompt and schema version that read the receipt. */
  promptVersion: PromptVersion;
};

/**
 * A congested model can stall a request for minutes while the SDK retries
 * "high demand" with backoff; a hard ceiling fails fast into the retryable
 * "failed" state instead.
 */
const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_RETRIES = 2;
/**
 * Caps one call's output cost. Thinking tokens count toward it, so it sits
 * well above what a long receipt's JSON needs (the schema's 300 items at about
 * 35 tokens each is about 10.5K). A reply that hits it fails as `invalid-output`
 * (`stopReasonKind`); a model looping at 100 to 200 tokens a second reaches the
 * step timeout before it.
 */
const MAX_OUTPUT_TOKENS = 16_384;

/**
 * The cap for a call at `effort`. Reasoning tokens count toward it, so the top levels get more
 * room or a long receipt can be billed and then cut off. Every model offered documents at least
 * 65,536 output tokens, except Groq's fixed "none".
 */
export function maxOutputTokensFor(effort: string | null): number {
  if (effort === "xhigh" || effort === "max") return 65_536;
  if (effort === "high") return 32_768;
  return MAX_OUTPUT_TOKENS;
}

const registries = new LruCache<ReturnType<typeof buildRegistry>>(CLIENT_CACHE_MAX);

/** The cache keys, for tests: they must never contain a key. */
export const registryCacheKeys = () => registries.keys();

function buildRegistry(keys: ProviderKeys) {
  return createProviderRegistry({
    google: createGoogle({ apiKey: keys.google }),
    anthropic: createAnthropic({ apiKey: keys.anthropic }),
    groq: createGroq({ apiKey: keys.groq }),
    openai: createOpenAI({ apiKey: keys.openai }),
  } satisfies Record<RegistryProviderId, unknown>);
}

/** One registry per key set (bounded LRU, keyed by a hash), so provider clients are reused across calls. */
export function registryFor(keys: ProviderKeys) {
  const cacheKey = configKey(Object.entries(keys).sort(([a], [b]) => (a < b ? -1 : 1)));
  let registry = registries.get(cacheKey);
  if (!registry) {
    registry = buildRegistry(keys);
    registries.set(cacheKey, registry);
  }
  return registry;
}

/**
 * Claude request settings, one entry per model so each choice is explicit.
 * - Structured output via `output_config.format` (JSON schema), never the forced
 *   `json` tool: Sonnet 5.5 and Opus 5.5 answer forced `tool_choice` with a 400.
 * - Effort `low` unless the chain step sets one (see `effortFor`): reading a receipt is
 *   transcription, not reasoning. The API defaults are `medium` (Haiku 5.5, Opus 5.5) and `high`
 *   (Sonnet 5.5).
 * - No `thinking` setting: adaptive thinking is the default, and Sonnet 5.5 and
 *   Opus 5.5 reject `disabled` and `budget_tokens`. No temperature/top-p/top-k either.
 */
const ANTHROPIC_OPTIONS: Record<
  string,
  Pick<AnthropicLanguageModelOptions, "structuredOutputMode">
> = {
  "claude-haiku-5-5": { structuredOutputMode: "outputFormat" },
  "claude-sonnet-5-5": { structuredOutputMode: "outputFormat" },
  "claude-opus-5-5": { structuredOutputMode: "outputFormat" },
};

/** Image types Claude reads; HEIC/HEIF are not among them. */
const ANTHROPIC_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * Claude API limit per image: 10 MB base64-encoded
 * (https://platform.claude.com/docs/en/build-with-claude/vision, checked 2026-11-07).
 * Read as 10,000,000 to stay on the safe side of MB vs MiB. Uploads may be 10 MB raw,
 * about 13.4 MB in base64. PDFs fall under the 32 MB request limit instead.
 */
const ANTHROPIC_MAX_IMAGE_BASE64_BYTES = 10_000_000;
/** Same page: larger images are a 400, which would read as bad-image and stop the chain. */
const ANTHROPIC_MAX_IMAGE_EDGE = 8000;

/**
 * Groq request settings. `qwen/qwen3.8-27b` thinks by default; "none" is its instruct mode, so
 * transcription does not spend the free plan's 8K tokens a minute on reasoning. JSON schema is
 * sent best-effort (`strict: false`): strict mode wants every keyword supported, and the reply
 * is checked against the full zod schema either way.
 */
const GROQ_OPTIONS: GroqLanguageModelOptions = { reasoningEffort: "none", strictJsonSchema: false };

/** Images only: the AI SDK's Groq provider rejects any other file part. */
const GROQ_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * Groq's vision docs cap a request with an image at 20 MB (checked 2026-11-07) and say a larger
 * one is a 400, which would read as bad-image and stop the chain. Counted on the base64 size.
 */
const GROQ_MAX_IMAGE_BASE64_BYTES = 20_000_000;

/**
 * OpenAI request settings (Responses API, the provider's default).
 * - `reasoningEffort` defaults to "none" (`effortFor`): reading a receipt is transcription, so no
 *   reasoning tokens are billed. Both offered models accept it (Luna and Terra: none, low, medium, high, xhigh, max;
 *   default medium). Not benchmarked against "low"; `bun run bench:ocr` can compare them.
 * - `store: false`: the Responses API otherwise keeps the response as application state for 30
 *   days (https://developers.openai.com/api/docs/guides/your-data). Nothing here reads it back.
 * - Strict JSON schema (the provider's default); the model's `schemaMode` drops keywords it may refuse.
 */
const OPENAI_OPTIONS: OpenAILanguageModelResponsesOptions = {
  store: false,
  strictJsonSchema: true,
};

/** Image types OpenAI reads (GIF only when not animated, which is not checked here). */
const OPENAI_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * OpenAI's vision docs reject an image over 30,000 patches of 32 px
 * (https://developers.openai.com/api/docs/guides/images-vision, checked 2026-11-07) and give no
 * per-file byte cap. A rejection is a 400 that would read as bad-image and stop the chain.
 */
const OPENAI_MAX_IMAGE_PATCHES = 30_000;

/** PDF input docs: each file under 50 MB, 50 MB combined (checked 2026-11-07). */
const OPENAI_MAX_PDF_BYTES = 50_000_000;

type AnthropicEffort = NonNullable<AnthropicLanguageModelOptions["effort"]>;
type GoogleThinkingLevel = "minimal" | "low" | "medium" | "high";

/**
 * Provider options for a model and a chain step's effort. Where we set the effort ourselves
 * (Claude, OpenAI, Groq) an unset step gets the model's default; Gemini is left at Google's own
 * default unless the step chooses a thinking level.
 */
export function providerOptionsFor(
  model: Exclude<ModelId, "fixture">,
  effort?: string,
): ProviderOptions | undefined {
  const [provider, ...rest] = model.split(":");
  const chosen = effortFor(model, effort);
  if (provider === "groq") return { groq: GROQ_OPTIONS } satisfies ProviderOptions;
  if (provider === "openai") {
    return {
      openai: { ...OPENAI_OPTIONS, reasoningEffort: chosen ?? "none" },
    } satisfies ProviderOptions;
  }
  if (provider === "google") {
    const level = effort !== undefined && chosen === effort ? effort : undefined;
    return level
      ? ({
          google: { thinkingConfig: { thinkingLevel: level as GoogleThinkingLevel } },
        } satisfies ProviderOptions)
      : undefined;
  }
  if (provider !== "anthropic") return undefined;
  const options = ANTHROPIC_OPTIONS[rest.join(":")];
  return options
    ? ({
        anthropic: { ...options, effort: (chosen ?? "low") as AnthropicEffort },
      } satisfies ProviderOptions)
    : undefined;
}

/**
 * Skips a step, before any request, for a file this model can't take. Not
 * `bad-image`: the file may be fine for the next model, so the chain goes on.
 */
function checkFile(model: Exclude<ModelId, "fixture">, file: ExtractReceiptInput["file"]) {
  const unsupported = (why: string) =>
    new OcrCallError("unsupported-file", null, new UnsupportedFileError(`${model}: ${why}`));
  if (model.startsWith("groq:")) {
    if (!GROQ_IMAGE_TYPES.has(file.mediaType)) throw unsupported(`no ${file.mediaType}`);
    if (Math.ceil(file.data.byteLength / 3) * 4 > GROQ_MAX_IMAGE_BASE64_BYTES) {
      throw unsupported("image over 20 MB");
    }
    return;
  }
  if (model.startsWith("openai:")) {
    if (file.mediaType === "application/pdf") {
      if (file.data.byteLength > OPENAI_MAX_PDF_BYTES) throw unsupported("PDF over 50 MB");
      return;
    }
    if (!OPENAI_IMAGE_TYPES.has(file.mediaType)) throw unsupported(`no ${file.mediaType}`);
    const size = imageSize(file.data);
    if (
      size &&
      Math.ceil(size.width / 32) * Math.ceil(size.height / 32) > OPENAI_MAX_IMAGE_PATCHES
    ) {
      throw unsupported(`image over ${OPENAI_MAX_IMAGE_PATCHES} patches`);
    }
    return;
  }
  if (!model.startsWith("anthropic:")) return;
  if (file.mediaType === "application/pdf") return;
  if (!ANTHROPIC_IMAGE_TYPES.has(file.mediaType)) throw unsupported(`no ${file.mediaType}`);
  if (Math.ceil(file.data.byteLength / 3) * 4 > ANTHROPIC_MAX_IMAGE_BASE64_BYTES) {
    throw unsupported("image over 10 MB base64");
  }
  const size = imageSize(file.data);
  if (size && Math.max(size.width, size.height) > ANTHROPIC_MAX_IMAGE_EDGE) {
    throw unsupported(`image over ${ANTHROPIC_MAX_IMAGE_EDGE} px`);
  }
}

const NO_USAGE: ExtractionUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
};

/** ai v7 totals already include cached input and reasoning output; the details split them out. */
export function toUsage(usage: LanguageModelUsage): ExtractionUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? null,
  };
}

/** A schema or parse failure was still a billed call; the SDK attaches its usage. */
function usageOf(error: unknown): ExtractionUsage | null {
  if (RetryError.isInstance(error)) return usageOf(error.lastError);
  if (NoObjectGeneratedError.isInstance(error) && error.usage) return toUsage(error.usage);
  return null;
}

/**
 * One extraction with one model: no fallback here, the caller owns routing.
 * Every failure is an `OcrCallError` with its kind and whatever usage is known.
 */
export async function extractReceipt(input: ExtractReceiptInput): Promise<ExtractReceiptResult> {
  if (input.model === "fixture") {
    const latency = fixtureLatencyMs();
    if (latency > 0) await new Promise((resolve) => setTimeout(resolve, latency));
    try {
      return {
        extraction: fixtureExtraction(input.file.data),
        usage: NO_USAGE,
        model: input.model,
        promptVersion: input.promptVersion ?? PROMPT_VERSION,
      };
    } catch (error) {
      throw new OcrCallError(classifyOcrError(error), null, error);
    }
  }
  checkFile(input.model, input.file);
  const result = await extractWith(registryFor(input.keys ?? {}).languageModel(input.model), {
    ...input,
    providerOptions: providerOptionsFor(input.model, input.effort),
    maxOutputTokens: maxOutputTokensFor(effortFor(input.model, input.effort)),
    schemaMode: input.schemaMode ?? ocrModel(input.model)?.schemaMode,
    cacheSystem: input.model.startsWith("anthropic:") && input.promptCache !== false,
  });
  return { ...result, model: input.model };
}

/** The model call itself, separate from the registry so tests can pass a mock model. */
export async function extractWith(
  model: LanguageModel,
  input: Omit<ExtractReceiptInput, "model" | "keys"> & {
    providerOptions?: ProviderOptions;
    maxOutputTokens?: number;
    schemaMode?: OcrModel["schemaMode"];
    /** Marks the system prompt as a cache breakpoint (Anthropic only; the image and date come after it). */
    cacheSystem?: boolean;
    /** For tests: the day v2's no-future-dates rule counts from. */
    now?: Date;
  },
): Promise<Omit<ExtractReceiptResult, "model">> {
  const promptVersion = input.promptVersion ?? PROMPT_VERSION;
  const prompt = promptFor(promptVersion, input.now);
  const text = { type: "text" as const, text: prompt.text };
  const file = { type: "file" as const, data: input.file.data, mediaType: input.file.mediaType };
  const withHint = input.ocrText
    ? [file, { type: "text" as const, text: ocrHintText(input.ocrText) }]
    : [file];
  let usage: ExtractionUsage | null = null;
  try {
    const result = await generateText({
      model,
      output: Output.object({ schema: receiptRequestSchema(promptVersion, input.schemaMode) }),
      maxOutputTokens: input.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      timeout: { totalMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS },
      maxRetries: input.maxRetries ?? DEFAULT_MAX_RETRIES,
      abortSignal: input.abortSignal,
      providerOptions: input.providerOptions,
      instructions:
        prompt.system !== undefined && input.cacheSystem
          ? {
              role: "system",
              content: prompt.system,
              providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
            }
          : prompt.system,
      messages: [
        { role: "user", content: prompt.fileFirst ? [...withHint, text] : [text, ...withHint] },
      ],
    });
    // Before `output`: reading it throws on an empty or truncated reply, which was still billed.
    usage = toUsage(result.usage);
    // Text that parsed is still not an extraction unless the model finished. Text that didn't
    // parse threw NoObjectGeneratedError, which classifyOcrError reads by the same finish reason.
    const stopped = stopReasonKind(result.finishReason);
    if (stopped) throw new OcrCallError(stopped, usage, new StopReasonError(result.finishReason));
    return { extraction: result.output, usage, promptVersion };
  } catch (error) {
    if (error instanceof OcrCallError) throw error;
    throw new OcrCallError(classifyOcrError(error), usageOf(error) ?? usage, error);
  }
}
