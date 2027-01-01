import { OCR_PROVIDERS, ocrModel, type ModelId, type OcrProviderId } from "@receipt-ocr/ai";
import { appSettings, eq, type DbClient } from "@receipt-ocr/db";
import { Config, Context, Effect, Layer, Option } from "effect";
import { z } from "zod";
import { insertAudit, transact, type AuditActor } from "./audit";
import { InvalidInput, type Conflict, type DbError, type NotFound } from "./errors";
import {
  DEFAULT_BATCH_MAX,
  DEFAULT_PLANS,
  MAX_BATCH,
  MAX_MEMBERS,
  MAX_STORAGE_BYTES,
  MB,
  type PlanPolicy,
  type PlanTable,
  type QuotaScope,
} from "./plans";
import { Db } from "./services";
import { emitEvent } from "./telemetry/logger";
import { errorFields } from "./telemetry/redact";

/**
 * Runtime settings an admin can change: plan limits, the OCR model chain and whose original photos are kept.
 * Stored as JSON in `app_settings`, validated on write and on read. A missing
 * row means the code defaults; an unreadable one, see `UnreadableSource`.
 */

const count = (max: number) => z.number().int().min(1).max(max);

/**
 * `defaults` fills fields a stored row predates (it was saved before they existed), so an older
 * save keeps its own numbers and gets the code default for the new ones. `scope` is not an admin
 * setting: it always comes from the code defaults, whatever a stored row says.
 */
const policySchema = (batchMax: z.ZodType<number>, defaults: PlanPolicy) =>
  z
    .object({
      workspaces: count(100),
      membersPerWorkspace: count(MAX_MEMBERS).default(defaults.membersPerWorkspace),
      scope: z
        .unknown()
        .optional()
        .transform((): QuotaScope => defaults.scope),
      receiptsPerDay: count(100_000),
      receiptsPerMonth: count(1_000_000).nullable().default(defaults.receiptsPerMonth),
      poolPerDay: count(10_000_000).nullable().default(defaults.poolPerDay),
      receiptsPerMinute: count(1_000),
      batchMax: batchMax.default(DEFAULT_BATCH_MAX),
      storageBytes: z
        .number()
        .int()
        .min(MB, "Storage must be at least 1 MB.")
        .max(MAX_STORAGE_BYTES, "Storage can be at most 1,000,000 MB.")
        .default(defaults.storageBytes),
    })
    .refine((p) => p.receiptsPerMinute <= p.receiptsPerDay, {
      message: "The per-minute limit can't be higher than the daily limit.",
      path: ["receiptsPerMinute"],
    })
    .refine((p) => p.receiptsPerMonth === null || p.receiptsPerDay <= p.receiptsPerMonth, {
      message: "The daily limit can't be higher than the monthly limit.",
      path: ["receiptsPerDay"],
    });

/** What an admin may save. */
export const planTableSchema = z.object({
  free: policySchema(count(MAX_BATCH), DEFAULT_PLANS.free),
  pro: policySchema(count(MAX_BATCH), DEFAULT_PLANS.pro),
});

/**
 * What is read back: a stored `batchMax` over MAX_BATCH (saved before the cap was lowered) is
 * clamped, so that one field doesn't send every customised limit back to the defaults.
 */
const storedBatchMax = z
  .number()
  .int()
  .min(1)
  .transform((n) => Math.min(n, MAX_BATCH));
export const storedPlanTableSchema = z.object({
  free: policySchema(storedBatchMax, DEFAULT_PLANS.free),
  pro: policySchema(storedBatchMax, DEFAULT_PLANS.pro),
});

/** Per-step budget; the whole chain also shares one deadline (see `Ocr`). */
export const DEFAULT_STEP_TIMEOUT_MS = 30_000;

const ocrStepSchema = z.object({
  model: z.string().refine((id) => ocrModel(id) !== undefined, "That model isn't on the list."),
  enabled: z.boolean(),
  timeoutMs: z.number().int().min(5_000).max(50_000).default(DEFAULT_STEP_TIMEOUT_MS),
  /** Reasoning effort; unset runs the model's default. Checked against the model in the chain. */
  effort: z.string().optional(),
});

const chainOf = <S extends z.ZodType<{ model: string }>>(step: S) =>
  z
    .array(step)
    .min(1)
    .max(5)
    .refine((chain) => new Set(chain.map((s) => s.model)).size === chain.length, {
      message: "Each model can appear once.",
    });

const supportsEffort = (model: string, effort: string) =>
  ocrModel(model)?.effort?.values.includes(effort) === true;

/** What an admin may save: an effort the model doesn't list is refused. */
export const ocrRoutingSchema = z.object({
  chain: chainOf(ocrStepSchema).superRefine((chain, ctx) => {
    chain.forEach((step, index) => {
      if (step.effort === undefined || supportsEffort(step.model, step.effort)) return;
      const model = ocrModel(step.model);
      const values = model?.effort?.values;
      ctx.addIssue({
        code: "custom",
        path: [index, "effort"],
        message: values
          ? `${model!.label} doesn't support effort "${step.effort}". Choose one of: ${values.join(", ")}.`
          : `${model?.label ?? step.model} has no effort setting.`,
      });
    });
  }),
});

/**
 * What is read back: a stored effort the model no longer lists (the allowlist changed since the
 * save) is dropped from that step, so one stale value doesn't send the whole chain back to the
 * defaults. The step then runs the model's default.
 */
export const storedOcrRoutingSchema = z.object({
  chain: chainOf(
    ocrStepSchema.transform(({ effort, ...step }) =>
      effort !== undefined && supportsEffort(step.model, effort) ? { ...step, effort } : step,
    ),
  ),
});

export type OcrStep = { model: ModelId; enabled: boolean; timeoutMs: number; effort?: string };
/** Ordered: the first enabled step whose provider has a key is the active model; the rest are fallbacks. */
export type OcrRouting = { chain: OcrStep[] };

/** Whose full, uncropped photos are kept: nobody's, those of workspaces an administrator owns, or everyone's. */
export const ORIGINALS_AUDIENCES = ["off", "admins", "everyone"] as const;
export type OriginalsAudience = (typeof ORIGINALS_AUDIENCES)[number];
export type OriginalsSetting = { keep: OriginalsAudience };

const originalsSchema = z.object({
  keep: z.enum(ORIGINALS_AUDIENCES, { error: "Choose whose original photos to keep." }),
});
/** Also used whenever the saved value can't be read: photos are kept only on a readable "yes". */
const DEFAULT_ORIGINALS: OriginalsSetting = { keep: "off" };

export type SettingKey = "plans" | "ocr" | "originals";

const SETTING_LABELS: Record<SettingKey, string> = {
  plans: "Plan limits",
  ocr: "OCR models",
  originals: "Original photos",
};

/**
 * What a key uses while its saved row can't be read, in order of preference:
 * - `last_read`: the last value this process read, which an admin chose. Never for `originals`.
 * - `readable_steps` (`ocr` only): the saved steps that still parse, since each stands alone. Plan
 *   limits aren't mixed field by field: saved and default numbers can break the rules between them.
 * - `defaults`: the code defaults: finite limits, and the default models except any the row turns
 *   off, even if that leaves none and uploads are refused.
 */
export type UnreadableSource = "last_read" | "readable_steps" | "defaults";

export type SettingsSnapshot = {
  plans: PlanTable;
  ocr: OcrRouting;
  originals: OriginalsSetting;
  /** When each key was last saved, and by whom; absent while it still uses the defaults. */
  saved: Partial<Record<SettingKey, { updatedAt: Date; updatedBy: string | null }>>;
  /** Keys whose saved row can't be read, and what is used instead. */
  unreadable: Partial<Record<SettingKey, UnreadableSource>>;
};

const nonEmpty = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map((value) => Option.isSome(value) && value.value.trim() !== ""),
  );

/** Which providers can run: a key is present in env (the value is never read out). */
export const providerAvailability: Effect.Effect<Record<OcrProviderId, boolean>> = Effect.all(
  Object.fromEntries(
    OCR_PROVIDERS.map((p) => [
      p.id,
      p.keyEnv
        ? nonEmpty(p.keyEnv)
        : // The keyless offline fixture runs only where OCR_PROVIDER=fixture opts in.
          Config.String("OCR_PROVIDER").pipe(
            Config.map((value) => value === "fixture"),
            Config.withDefault(false),
          ),
    ]),
  ) as Record<OcrProviderId, Config.Config<boolean>>,
).pipe(
  Effect.orElseSucceed(
    () =>
      Object.fromEntries(OCR_PROVIDERS.map((p) => [p.id, false])) as Record<OcrProviderId, boolean>,
  ),
);

/**
 * The chain used until an admin saves one. Steps whose provider has no key are skipped (see
 * `activeChain`). No step sets an effort: Haiku runs at low (`CLAUDE_EFFORT`), Flash-Lite at the
 * provider's default (minimal), Groq has none.
 */
export const DEFAULT_OCR_MODELS: readonly ModelId[] = [
  "anthropic:claude-haiku-5-5",
  "google:gemini-3.5-flash-lite",
  "groq:qwen/qwen3.8-27b",
];

/** `OCR_PROVIDER=fixture` swaps the chain for the offline fixture; nothing else configures it. */
const defaultOcrRouting: Effect.Effect<OcrRouting> = Config.String("OCR_PROVIDER").pipe(
  Config.withDefault("google"),
  Effect.orElseSucceed(() => "google"),
  Effect.map((provider) => ({
    chain: (provider === "fixture" ? (["fixture"] as const) : DEFAULT_OCR_MODELS).map((model) => ({
      model,
      enabled: true,
      timeoutMs: DEFAULT_STEP_TIMEOUT_MS,
    })),
  })),
);

const turnedOff = z.object({ model: z.string(), enabled: z.literal(false) });

/** What a saved chain that doesn't parse still gives: its readable steps, else the defaults without the models it turns off. */
function recoverChain(
  value: unknown,
  defaults: OcrRouting,
): { source: UnreadableSource; routing: OcrRouting } {
  const saved = z.object({ chain: z.array(z.unknown()) }).safeParse(value).data?.chain ?? [];
  const steps = saved.flatMap(
    (step) => storedOcrRoutingSchema.safeParse({ chain: [step] }).data?.chain ?? [],
  );
  const readable = storedOcrRoutingSchema.safeParse({ chain: steps }).data;
  if (readable?.chain.some((step) => step.enabled)) {
    return { source: "readable_steps", routing: readable as OcrRouting };
  }
  const off = new Set(saved.flatMap((step) => turnedOff.safeParse(step).data?.model ?? []));
  const chain = defaults.chain.map((step) =>
    off.has(step.model) ? { ...step, enabled: false } : step,
  );
  return { source: "defaults", routing: { chain } };
}

const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? "Those values aren't valid.";

export class Settings extends Context.Service<
  Settings,
  {
    /** Cached for 30 s per process; the process that saves sees its change at once. */
    readonly get: Effect.Effect<SettingsSnapshot>;
    readonly plans: Effect.Effect<PlanTable>;
    readonly ocr: Effect.Effect<OcrRouting>;
    readonly originals: Effect.Effect<OriginalsSetting>;
    /**
     * Validates and stores a value with its audit row in one transaction, then
     * drops the cache. Returns the stored value it replaced.
     */
    readonly save: <K extends SettingKey>(
      key: K,
      value: unknown,
      audit: AuditActor,
    ) => Effect.Effect<
      { previous: SettingsSnapshot[K]; next: SettingsSnapshot[K] },
      InvalidInput | Conflict | NotFound | DbError
    >;
  }
>()("@receipt-ocr/core/Settings") {
  static readonly Live = Layer.effect(
    Settings,
    Effect.gen(function* () {
      const db = yield* Db;
      const { use } = db;

      /** The last value of each key read from a good row (or from there being none). */
      const lastRead: { plans?: PlanTable; ocr?: OcrRouting } = {};

      const load = Effect.gen(function* () {
        const defaultOcr = yield* defaultOcrRouting;
        const rows = yield* use((db: DbClient) => db.select().from(appSettings));
        const row = (key: SettingKey) => rows.find((r) => r.key === key);
        const plansRow = row("plans");
        const ocrRow = row("ocr");
        const originalsRow = row("originals");
        const saved: SettingsSnapshot["saved"] = {};
        for (const r of [plansRow, ocrRow, originalsRow]) {
          if (r) saved[r.key as SettingKey] = { updatedAt: r.updatedAt, updatedBy: r.updatedBy };
        }
        const unreadable: SettingsSnapshot["unreadable"] = {};
        const reject = (key: SettingKey, error: z.ZodError, source: UnreadableSource) => {
          unreadable[key] = source;
          // An event of its own: as a notice on whichever request read it, it wouldn't name the key.
          return emitEvent({
            event: "settings.invalid_row",
            unit: "log",
            level: "error",
            kind: key,
            settings: {
              source,
              invalid_paths: [...new Set(error.issues.map((issue) => issue.path.join(".")))],
            },
          });
        };

        const plans = storedPlanTableSchema.safeParse(plansRow ? plansRow.value : DEFAULT_PLANS);
        if (plans.success) lastRead.plans = plans.data;
        else yield* reject("plans", plans.error, lastRead.plans ? "last_read" : "defaults");

        const ocr = storedOcrRoutingSchema.safeParse(ocrRow ? ocrRow.value : defaultOcr);
        const recovered = ocr.success ? null : recoverChain(ocrRow?.value, defaultOcr);
        if (ocr.success) lastRead.ocr = ocr.data as OcrRouting;
        else yield* reject("ocr", ocr.error, lastRead.ocr ? "last_read" : recovered!.source);

        const originals = originalsSchema.safeParse(
          originalsRow ? originalsRow.value : DEFAULT_ORIGINALS,
        );
        if (!originals.success) yield* reject("originals", originals.error, "defaults");

        return {
          plans: lastRead.plans ?? DEFAULT_PLANS,
          ocr: lastRead.ocr ?? recovered?.routing ?? defaultOcr,
          originals: originals.data ?? DEFAULT_ORIGINALS,
          saved,
          unreadable,
        } satisfies SettingsSnapshot;
      }).pipe(
        // A database blip must not lift the limits or change the models: keep the last values
        // read, or the defaults, briefly. Keeping originals stops instead.
        Effect.catch((error) =>
          Effect.logError("settings.load_failed", { error: errorFields(error) }).pipe(
            Effect.andThen(defaultOcrRouting),
            Effect.map((defaultOcr) => ({
              plans: lastRead.plans ?? DEFAULT_PLANS,
              ocr: lastRead.ocr ?? defaultOcr,
              originals: DEFAULT_ORIGINALS,
              saved: {},
              unreadable: {},
            })),
          ),
        ),
      );

      const [cached, invalidate] = yield* Effect.cachedInvalidateWithTTL(load, "30 seconds");

      const validate = (key: SettingKey, value: unknown) =>
        Effect.gen(function* () {
          if (key === "plans") {
            const result = planTableSchema.safeParse(value);
            if (!result.success)
              return yield* new InvalidInput({ message: firstIssue(result.error) });
            return result.data;
          }
          if (key === "originals") {
            const result = originalsSchema.safeParse(value);
            if (!result.success)
              return yield* new InvalidInput({ message: firstIssue(result.error) });
            return result.data;
          }
          const result = ocrRoutingSchema.safeParse(value);
          if (!result.success)
            return yield* new InvalidInput({ message: firstIssue(result.error) });
          const available = yield* providerAvailability;
          const enabled = result.data.chain.filter((step) => step.enabled);
          if (enabled.length === 0) {
            return yield* new InvalidInput({ message: "Turn on at least one model." });
          }
          const missing = enabled.find((step) => !available[ocrModel(step.model)!.provider]);
          if (missing) {
            return yield* new InvalidInput({
              message: `${ocrModel(missing.model)!.label} has no API key on the server, so it can't be turned on.`,
            });
          }
          return result.data;
        });

      return {
        get: cached,
        plans: Effect.map(cached, (s) => s.plans),
        ocr: Effect.map(cached, (s) => s.ocr),
        originals: Effect.map(cached, (s) => s.originals),
        save: (key, value, audit) =>
          Effect.gen(function* () {
            const next = yield* validate(key, value);
            const fallback: SettingsSnapshot[SettingKey] = {
              plans: DEFAULT_PLANS,
              ocr: yield* defaultOcrRouting,
              originals: DEFAULT_ORIGINALS,
            }[key];
            const schema: z.ZodType<unknown> = {
              plans: storedPlanTableSchema,
              ocr: storedOcrRoutingSchema,
              originals: originalsSchema,
            }[key];
            const previous = yield* transact(async (tx) => {
              // Read under a row lock, not from the cache, so `previous` is what this save replaces.
              const [row] = await tx
                .select({ value: appSettings.value })
                .from(appSettings)
                .where(eq(appSettings.key, key))
                .for("update");
              const parsed = row ? schema.safeParse(row.value) : null;
              const previous = parsed?.success ? parsed.data : fallback;
              const now = new Date();
              await tx
                .insert(appSettings)
                .values({ key, value: next, updatedBy: audit.actor.id, updatedAt: now })
                .onConflictDoUpdate({
                  target: appSettings.key,
                  set: { value: next, updatedBy: audit.actor.id, updatedAt: now },
                });
              await insertAudit(tx, {
                ...audit,
                action: `settings.${key}`,
                targetType: "settings",
                targetId: key,
                targetLabel: SETTING_LABELS[key],
                metadata: { from: previous, to: next },
              });
              return previous;
            }).pipe(Effect.provideService(Db, db));
            yield* invalidate;
            return { previous, next } as never;
          }),
      };
    }),
  );
}
