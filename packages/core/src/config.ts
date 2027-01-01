import type { S3StorageConfig } from "@receipt-ocr/storage";
import { Config, ConfigProvider, Effect, Option, Redacted, Schema } from "effect";
import { NotConfigured } from "./errors";

/**
 * Config is split per service and read where it is used, so a missing Gemini
 * key only disables extraction: history, receipt pages and export keep working.
 */

/**
 * Reads the environment as it is now. Effect's default provider copies it on first use and takes a
 * blank value for an unset one, which would turn a blank `OCR_DAILY_CAP` into "no cap". Part of
 * `makeAppLayer`; an effect that reads settings outside the runtime provides it itself.
 */
export const EnvConfigLive = ConfigProvider.layer(
  ConfigProvider.fromEnvRecord(process.env, { preserveEmptyStrings: true }),
);

/** A setting that must be there and not blank. */
export const requiredSetting = (name: string) =>
  Config.schema(Schema.String.check(Schema.makeFilter((v) => v.trim() !== "")), name);

/** `requiredSetting` for a secret: redacted when printed. */
export const requiredSecret = (name: string) => Config.map(requiredSetting(name), Redacted.make);

const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((v) => v.trim() !== "")),
    Config.map(Option.getOrUndefined),
  );

export const DatabaseUrl = requiredSecret("DATABASE_URL");

const storageConfig = Config.all({
  endpoint: optional("S3_ENDPOINT"),
  region: Config.String("S3_REGION").pipe(Config.withDefault("auto")),
  bucket: requiredSetting("S3_BUCKET"),
  accessKeyId: requiredSetting("S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredSecret("S3_SECRET_ACCESS_KEY"),
  forcePathStyle: Config.Boolean("S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
});

export const loadStorageConfig: Effect.Effect<S3StorageConfig, NotConfigured> = storageConfig.pipe(
  Effect.map((c) => ({ ...c, secretAccessKey: Redacted.value(c.secretAccessKey) })),
  Effect.mapError(
    (cause) => new NotConfigured({ message: "Receipt storage is not configured", cause }),
  ),
);

/**
 * Only `STORAGE_ORPHAN_SWEEP_DELETE=true` lets the orphan sweep delete what it finds. Anything else,
 * other spellings of yes included, keeps it report-only.
 */
export const loadOrphanSweepDelete: Effect.Effect<boolean> = Config.String(
  "STORAGE_ORPHAN_SWEEP_DELETE",
).pipe(
  Effect.map((value) => value === "true"),
  Effect.orElseSucceed(() => false),
);

const badDailyCap = (cause?: unknown) =>
  new NotConfigured({ message: "OCR_DAILY_CAP must be an integer", cause });

/** Optional ceiling on receipts created per UTC day across all users: a spend guard. */
export const loadDailyOcrCap: Effect.Effect<number | undefined, NotConfigured> = Config.option(
  Config.String("OCR_DAILY_CAP"),
).pipe(
  Effect.mapError(badDailyCap),
  Effect.flatMap((value) => {
    if (Option.isNone(value)) return Effect.succeed(undefined);
    // Not `Config.Int`, which refuses "1000\n" (a pasted newline). `Number` ignores the spaces
    // around a number and reads a blank as 0: no uploads, never "no cap".
    const cap = Number(value.value);
    return Number.isInteger(cap) ? Effect.succeed(cap) : Effect.fail(badDailyCap());
  }),
);
