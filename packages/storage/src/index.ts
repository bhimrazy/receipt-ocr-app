import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { configKey, s3Clients } from "./client-cache";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type S3StorageConfig = {
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
};

/** One client per config (bounded LRU, keyed by a hash), so keep-alive connections and TLS sessions are reused. */
export function s3Client(config: S3StorageConfig): S3Client {
  const key = configKey([
    config.endpoint,
    config.region,
    config.accessKeyId,
    config.secretAccessKey,
    config.forcePathStyle,
  ]);
  let client = s3Clients.get(key);
  if (!client) {
    client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
    s3Clients.set(key, client);
  }
  return client;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};

/**
 * Keyed by id, a per-request nonce and the sniffed type only: the client's file name never reaches the
 * key. The nonce keeps two requests for one receipt id (a retry racing its original) from sharing an
 * object, so each removes only its own. Keys made before the nonce existed have none.
 */
export function receiptObjectKey(
  userId: string,
  receiptId: string,
  mediaType: string,
  nonce: string,
) {
  return `users/${userId}/receipts/${receiptId}-${nonce}.${EXTENSIONS[mediaType] ?? "bin"}`;
}

/** Every kept original lives under here, apart from the receipts (`users/`). */
export const ORIGINALS_PREFIX = "originals/";

/** The full photo behind a cropped receipt, always a JPEG. No user id in the key. The nonce is `receiptObjectKey`'s. */
export function originalObjectKey(receiptId: string, nonce: string) {
  return `${ORIGINALS_PREFIX}${receiptId}-${nonce}.jpg`;
}

export async function putObject(
  config: S3StorageConfig,
  input: { key: string; body: Uint8Array; contentType: string },
  signal?: AbortSignal,
): Promise<void> {
  await s3Client(config).send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
    }),
    { abortSignal: signal },
  );
}

/** The key doesn't exist in the bucket: another attempt won't find it either. */
export class ObjectNotFound extends Error {
  override readonly name = "ObjectNotFound";
}

/** @throws ObjectNotFound when the key doesn't exist. */
export async function getObject(
  config: S3StorageConfig,
  key: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await s3Client(config)
    .send(new GetObjectCommand({ Bucket: config.bucket, Key: key }), { abortSignal: signal })
    .catch((error: unknown) => {
      if (error instanceof NoSuchKey) throw new ObjectNotFound("No such key", { cause: error });
      throw error;
    });
  if (!response.Body) throw new Error(`Object ${key} has no body`);
  return response.Body.transformToByteArray();
}

/**
 * The object's size in bytes, from a HEAD request (nothing is downloaded).
 * @throws ObjectNotFound when the key doesn't exist.
 */
export async function objectSize(
  config: S3StorageConfig,
  key: string,
  signal?: AbortSignal,
): Promise<number> {
  const response = await s3Client(config)
    .send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }), { abortSignal: signal })
    .catch((error: unknown) => {
      // A HEAD has no body, so a missing key comes back as a bare 404 rather than NoSuchKey.
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode;
      if (status === 404) throw new ObjectNotFound("No such key", { cause: error });
      throw error;
    });
  if (response.ContentLength === undefined) throw new Error(`Object ${key} has no size`);
  return response.ContentLength;
}

/**
 * Reachability and credentials check for health probes: a HEAD on a key that
 * need not exist. 200 or 404 means the bucket answered an authenticated request.
 * AWS S3 answers 403 for a missing key without s3:ListBucket, which reads as down.
 */
export async function probeBucket(config: S3StorageConfig, signal?: AbortSignal): Promise<void> {
  try {
    await s3Client(config).send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: "health/probe" }),
      { abortSignal: signal },
    );
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404) throw error;
  }
}

export type ListedObject = { key: string; lastModified: Date };

/**
 * One page of the keys under `prefix` (at most `maxKeys`; S3 caps it at 1000), in key order,
 * after `startAfter`. `next` is the `startAfter` for the following page, absent on the last.
 * A key, unlike a continuation token, can resume the listing in a later job.
 */
export async function listObjects(
  config: S3StorageConfig,
  input: { prefix: string; startAfter?: string; maxKeys?: number },
  signal?: AbortSignal,
): Promise<{ objects: ListedObject[]; next?: string }> {
  const result = await s3Client(config).send(
    new ListObjectsV2Command({
      Bucket: config.bucket,
      Prefix: input.prefix,
      StartAfter: input.startAfter,
      MaxKeys: input.maxKeys ?? 1000,
    }),
    { abortSignal: signal },
  );
  const objects = (result.Contents ?? []).flatMap((o) =>
    o.Key && o.LastModified ? [{ key: o.Key, lastModified: o.LastModified }] : [],
  );
  const last = result.Contents?.at(-1)?.Key;
  return { objects, ...(result.IsTruncated && last ? { next: last } : {}) };
}

/** Deletes keys in batches of the S3 maximum (1000) per request. */
export async function deleteObjects(
  config: S3StorageConfig,
  keys: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    const result = await s3Client(config).send(
      new DeleteObjectsCommand({
        Bucket: config.bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
      { abortSignal: signal },
    );
    if (result.Errors?.length) {
      throw new Error(
        `Failed to delete ${result.Errors.length} object(s): ${result.Errors[0]?.Message}`,
      );
    }
  }
}

const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]));

/** Signing times are floored to this window, so renders within it get the same URL. */
const SIGN_WINDOW_SECONDS = 60 * 5;

/**
 * Short-lived read URL. The response type is pinned from the key's (sniffed)
 * extension, so a changed object's metadata can't turn it into HTML, and PDFs
 * download instead of rendering on the bucket's origin.
 *
 * The signature is dated at the start of the current 5-minute window, so the
 * URL is identical for every render in it and the browser can reuse its cached
 * response. It is signed for `expiresIn` plus one window, so every URL handed
 * out stays valid for at least `expiresIn`. `max-age` is one window: after it
 * pages render a new URL, so a longer cache would never be hit. `private`
 * keeps shared caches out. `now` is for tests.
 */
export async function signedGetUrl(
  config: S3StorageConfig,
  key: string,
  expiresIn = 60 * 10,
  now = Date.now(),
) {
  const ext = key.slice(key.lastIndexOf(".") + 1);
  const type = TYPES[ext] ?? "application/octet-stream";
  const inline = type.startsWith("image/");
  const windowMs = SIGN_WINDOW_SECONDS * 1000;
  return getSignedUrl(
    s3Client(config),
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: key,
      ResponseContentType: type,
      ResponseCacheControl: `private, max-age=${SIGN_WINDOW_SECONDS}, immutable`,
      ResponseContentDisposition: inline
        ? "inline"
        : `attachment; filename="receipt.${TYPES[ext] ? ext : "bin"}"`,
    }),
    {
      expiresIn: expiresIn + SIGN_WINDOW_SECONDS,
      signingDate: new Date(Math.floor(now / windowMs) * windowMs),
    },
  );
}

/**
 * A database backup's object key: filed under its retention tier, so the bucket's lifecycle and lock
 * rules can match by prefix. `<tier>/<YYYY-MM-DD>/receipt-ocr-<YYYYMMDDTHHMMSSZ>-<run id prefix>.dump.age`,
 * dated in UTC. The run id prefix keeps two runs in one second apart.
 */
export function backupObjectKey(tier: string, startedAt: Date, runId: string) {
  const iso = startedAt.toISOString();
  const stamp = `${iso.slice(0, 19).replaceAll("-", "").replaceAll(":", "")}Z`;
  return `${tier}/${iso.slice(0, 10)}/receipt-ocr-${stamp}-${runId.slice(0, 8)}.dump.age`;
}

/** The manifest written beside a backup once its restore drill passed. */
export function backupManifestKey(objectKey: string) {
  return objectKey.replace(/\.dump\.age$/, ".manifest.json");
}

/**
 * Short-lived URL that downloads the object as `filename`, whatever its stored metadata says.
 * Unlike `signedGetUrl`, it is signed at the current time, never reused, and never cached.
 */
export async function signedDownloadUrl(
  config: S3StorageConfig,
  key: string,
  filename: string,
  expiresIn = 300,
) {
  return getSignedUrl(
    s3Client(config),
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: key,
      ResponseContentType: "application/octet-stream",
      ResponseCacheControl: "no-store",
      ResponseContentDisposition: `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
    }),
    { expiresIn },
  );
}

/** Deletes one key; deleting a key that doesn't exist succeeds. */
export async function deleteObject(
  config: S3StorageConfig,
  key: string,
  signal?: AbortSignal,
): Promise<void> {
  await s3Client(config).send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }), {
    abortSignal: signal,
  });
}
