import { deleteObject, signedDownloadUrl, type S3StorageConfig } from "@receipt-ocr/storage";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";
import { requiredSecret, requiredSetting } from "../config";
import { NotConfigured, StorageError } from "../errors";

/**
 * The backup bucket: separate from receipts, with its own credentials (`BACKUP_S3_*`, named like
 * the receipts bucket's `S3_*`). The app's token signs downloads and deletes manual copies; the
 * runner's token writes. Neither can decrypt a backup.
 */

export const BACKUP_BUCKET_ENV = [
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

const bucketConfig = Config.all({
  endpoint: Config.option(requiredSetting("BACKUP_S3_ENDPOINT")).pipe(
    Config.map(Option.getOrUndefined),
  ),
  region: Config.String("BACKUP_S3_REGION").pipe(Config.withDefault("auto")),
  bucket: requiredSetting("BACKUP_S3_BUCKET"),
  accessKeyId: requiredSetting("BACKUP_S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredSecret("BACKUP_S3_SECRET_ACCESS_KEY"),
  forcePathStyle: Config.Boolean("BACKUP_S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
});

export const loadBackupBucketConfig: Effect.Effect<S3StorageConfig, NotConfigured> =
  bucketConfig.pipe(
    Effect.map((c) => ({ ...c, secretAccessKey: Redacted.value(c.secretAccessKey) })),
    Effect.mapError(
      (cause) => new NotConfigured({ message: "The backup bucket is not configured", cause }),
    ),
  );

/** Which of the required settings are missing (names only), for the panel's set-up state. */
export const missingBackupBucketEnv: Effect.Effect<string[]> = Effect.sync(() =>
  BACKUP_BUCKET_ENV.filter((name) => !process.env[name]?.trim()),
);

type BucketFailure = StorageError | NotConfigured;

export class BackupBucket extends Context.Service<
  BackupBucket,
  {
    readonly remove: (key: string) => Effect.Effect<void, BucketFailure>;
    /** A 5-minute URL that downloads the encrypted file as `filename`. */
    readonly downloadUrl: (key: string, filename: string) => Effect.Effect<string, BucketFailure>;
  }
>()("@receipt-ocr/core/BackupBucket") {
  static readonly Live = Layer.succeed(BackupBucket, {
    remove: (key) =>
      call("Failed to delete the backup", (config, signal) => deleteObject(config, key, signal)),
    downloadUrl: (key, filename) =>
      call("Failed to sign the backup download", (config) =>
        signedDownloadUrl(config, key, filename),
      ),
  });
}

const call = <A>(
  message: string,
  run: (config: S3StorageConfig, signal: AbortSignal) => Promise<A>,
) =>
  Effect.flatMap(loadBackupBucketConfig, (config) =>
    Effect.tryPromise({
      try: (signal) => run(config, signal),
      catch: (cause) => new StorageError({ message, cause }),
    }),
  );
