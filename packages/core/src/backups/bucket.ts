import {
  deleteObject,
  getObject,
  putObject,
  signedDownloadUrl,
  type S3StorageConfig,
} from "@receipt-ocr/storage";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";
import { NotConfigured, StorageError } from "../errors";

/**
 * The backup bucket: separate from receipts, with its own credentials (`BACKUP_S3_*`, named like
 * the receipts bucket's `S3_*`). The app's token lists, signs downloads and deletes; the runner's
 * token writes. Neither can decrypt a backup.
 */

export const BACKUP_BUCKET_ENV = [
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

const nonEmpty = (name: string) =>
  Config.string(name).pipe(
    Config.validate({ message: `${name} must not be empty`, validation: (v) => v.trim() !== "" }),
  );

const bucketConfig = Config.all({
  endpoint: Config.option(nonEmpty("BACKUP_S3_ENDPOINT")).pipe(Config.map(Option.getOrUndefined)),
  region: Config.string("BACKUP_S3_REGION").pipe(Config.withDefault("auto")),
  bucket: nonEmpty("BACKUP_S3_BUCKET"),
  accessKeyId: nonEmpty("BACKUP_S3_ACCESS_KEY_ID"),
  secretAccessKey: Config.redacted(nonEmpty("BACKUP_S3_SECRET_ACCESS_KEY")),
  forcePathStyle: Config.boolean("BACKUP_S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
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

export class BackupBucket extends Context.Tag("@receipt-ocr/core/BackupBucket")<
  BackupBucket,
  {
    readonly put: (
      key: string,
      body: Uint8Array,
      contentType: string,
    ) => Effect.Effect<void, BucketFailure>;
    readonly get: (key: string) => Effect.Effect<Uint8Array, BucketFailure>;
    readonly remove: (key: string) => Effect.Effect<void, BucketFailure>;
    /** A 5-minute URL that downloads the encrypted file as `filename`. */
    readonly downloadUrl: (key: string, filename: string) => Effect.Effect<string, BucketFailure>;
  }
>() {
  static readonly Live = Layer.succeed(BackupBucket, {
    put: (key, body, contentType) =>
      call("Failed to store the backup", (config, signal) =>
        putObject(config, { key, body, contentType }, signal),
      ),
    get: (key) =>
      call("Failed to read the backup", (config, signal) => getObject(config, key, signal)),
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
