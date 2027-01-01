import type { S3StorageConfig } from "@receipt-ocr/storage";
import { Config, Effect, Option, Redacted } from "effect";
import { NotConfigured } from "./errors";

/**
 * Config is split per service and read where it is used, so a missing Gemini
 * key only disables extraction: history, receipt pages and export keep working.
 */

/** A setting that must be there and not blank. */
export const requiredSetting = (name: string) =>
  Config.string(name).pipe(
    Config.validate({ message: `${name} must not be empty`, validation: (v) => v.trim() !== "" }),
  );

/** `requiredSetting` for a secret: redacted when printed. */
export const requiredSecret = (name: string) => Config.map(requiredSetting(name), Redacted.make);

const optional = (name: string) =>
  Config.option(Config.string(name)).pipe(
    Config.map(Option.filter((v) => v.trim() !== "")),
    Config.map(Option.getOrUndefined),
  );

export const DatabaseUrl = requiredSecret("DATABASE_URL");

const storageConfig = Config.all({
  endpoint: optional("S3_ENDPOINT"),
  region: Config.string("S3_REGION").pipe(Config.withDefault("auto")),
  bucket: requiredSetting("S3_BUCKET"),
  accessKeyId: requiredSetting("S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredSecret("S3_SECRET_ACCESS_KEY"),
  forcePathStyle: Config.boolean("S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
});

export const loadStorageConfig: Effect.Effect<S3StorageConfig, NotConfigured> = storageConfig.pipe(
  Effect.map((c) => ({ ...c, secretAccessKey: Redacted.value(c.secretAccessKey) })),
  Effect.mapError(
    (cause) => new NotConfigured({ message: "Receipt storage is not configured", cause }),
  ),
);

/**
 * `STORAGE_ORPHAN_SWEEP_DELETE=true` lets the orphan sweep delete what it finds. Anything else,
 * an invalid value included, keeps it report-only.
 */
export const loadOrphanSweepDelete: Effect.Effect<boolean> = Config.boolean(
  "STORAGE_ORPHAN_SWEEP_DELETE",
).pipe(
  Config.withDefault(false),
  Effect.orElseSucceed(() => false),
);

/** Optional ceiling on receipts created per UTC day across all users: a spend guard. */
export const loadDailyOcrCap: Effect.Effect<number | undefined, NotConfigured> = Config.option(
  Config.integer("OCR_DAILY_CAP"),
).pipe(
  Effect.map(Option.getOrUndefined),
  Effect.mapError(
    (cause) => new NotConfigured({ message: "OCR_DAILY_CAP must be an integer", cause }),
  ),
);
