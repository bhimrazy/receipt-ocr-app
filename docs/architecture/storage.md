# packages/storage

Plain functions over the AWS S3 client, so the same code talks to Cloudflare R2 (production), AWS S3 or RustFS
(local and CI). Only configuration changes between them. Core wraps these functions in its `Storage` service
([`services.ts`](../../packages/core/src/services.ts)).

## Public API

All in [`src/index.ts`](../../packages/storage/src/index.ts):

| Export                                        | Does                                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `S3StorageConfig`                             | `endpoint`, `region`, `bucket`, `accessKeyId`, `secretAccessKey`, `forcePathStyle`                             |
| `receiptObjectKey(userId, id, type)`          | `users/<userId>/receipts/<receiptId>.<ext>`                                                                    |
| `originalObjectKey(receiptId, nonce)`         | `originals/<receiptId>-<nonce>.jpg`, the full photo behind an edited receipt                                   |
| `putObject`, `getObject`                      | Store and read one object; `getObject` throws `ObjectNotFound` for a missing key (the SDK's typed `NoSuchKey`) |
| `objectSize(config, key)`                     | The object's size from a HEAD (nothing downloaded); a 404 throws `ObjectNotFound`                              |
| `listObjects(config, { prefix, startAfter })` | One page (up to 1,000) of keys and their `LastModified`, in key order; `next` resumes after the last key       |
| `deleteObjects(config, keys)`                 | Delete in batches of 1,000 (the S3 maximum); throws if any key fails                                           |
| `signedGetUrl(config, key, expiresIn)`        | A read URL valid 10 to 15 minutes by default, stable within a 5-minute window                                  |
| `s3Client(config)`                            | The cached client for a config                                                                                 |

## Data flow

```mermaid
sequenceDiagram
  participant C as core Storage
  participant S as packages/storage
  participant B as Bucket (R2, S3, RustFS)
  participant U as Browser

  C->>S: putObject(key, bytes, sniffed type)
  S->>B: PutObject
  C->>S: signedGetUrl(key)
  S-->>C: URL with pinned content type, 10 min
  C-->>U: page includes the signed URL
  U->>B: GET signed URL
```

Configuration is read by core per call ([`config.ts`](../../packages/core/src/config.ts)): `S3_ENDPOINT` (unset
for AWS), `S3_REGION` (default `auto`, right for R2), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`,
`S3_FORCE_PATH_STYLE` (default `true`; needed for RustFS).

## Design principles and invariants

- **Keys never contain user input.** A receipt's key is built from the user id, the receipt id and the extension of the
  type sniffed from the file's bytes. An [original](flows/upload-and-extraction.md#original-photos)'s holds only the receipt id and a nonce. The uploaded file name is stored in `receipts.file_name` only.
- **The bucket stays private.** Images reach the browser only through signed URLs.
- **Signed URLs are cacheable, privately.** The signature is dated at the start of a 5-minute window, so repeat renders get the
  same URL. It is signed for `expiresIn` plus that window, so a URL handed out late in a window still works for the
  full `expiresIn` (an "Open full size" click minutes later doesn't hit an expired link).
  `ResponseCacheControl: private, max-age=300, immutable` lets the browser reuse the image for the window; after it,
  pages render a new URL.
- **Signed URLs pin the response type.** `ResponseContentType` comes from the key's extension, so a changed object's
  metadata can't make the bucket serve HTML. Images are served `inline`; PDFs and anything else as an `attachment`,
  so they never render on the bucket's origin.
- **One client per config.** Clients are cached in a 16-entry LRU keyed by a SHA-256 of the settings (never the
  secret itself), so keep-alive connections and TLS sessions are reused across requests. Only the Map keys are
  hashed: a cached client still holds its credentials in memory. Evicted clients are destroyed.
- **Sizes come from the database, not the bucket.** The storage cap sums `receipts.file_bytes`, recorded at upload;
  nothing lists the bucket to count a workspace. `objectSize` is only for `receipt.file_size_backfill`, which fills
  the column for receipts stored before it existed. A HEAD on a missing key has no body, so the SDK raises a bare
  404 rather than `NoSuchKey`; `objectSize` maps the status, which R2, S3 and RustFS all send.
- **Missing config is local.** If `S3_*` is unset, only storage operations fail (`NotConfigured`); receipt pages
  still load without an image.

## How to test it

[`index.test.ts`](../../packages/storage/tests/index.test.ts) covers keys, signed-URL parameters and how missing keys
are reported (`bun run test`).
Real reads and writes run in the core integration suite and the e2e job against RustFS.

## Common changes

- **Accept a new file type.** Add it to `ACCEPTED_MEDIA_TYPES` in
  [`upload-limits.ts`](../../packages/core/src/upload-limits.ts), its magic bytes to `sniffMediaType` in
  [`files.ts`](../../packages/core/src/files.ts), and its extension to `EXTENSIONS` here. Check the model accepts it.
- **Move to another S3-compatible store.** Change the `S3_*` variables; the code does not change. Create the bucket
  private, with a token that can list, read, write and delete objects (on AWS, `s3:ListBucket` too: the orphan sweep
  lists keys). Give each database its own bucket: the [orphan sweep](flows/jobs.md#orphan-sweep) treats every receipt
  file and original whose row isn't in its database as orphaned.
