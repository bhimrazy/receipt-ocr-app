// Web Share Target handoff. public/sw.js receives the POST from the Android share sheet, keeps
// the files in Cache Storage and redirects to the upload page, which takes them from here.
// The constants are repeated in public/sw.js (a plain script); share-target.test.ts keeps them equal.

export const SHARE_TARGET_PATH = "/share-target";
/** The multipart field name in the manifest's share_target. */
export const SHARE_TARGET_FIELD = "receipts";
export const SHARED_CACHE = "receiptocr-shared";
export const SHARED_NAME_HEADER = "x-shared-name";
/** The file's own type, which may be empty; the upload panel then goes by the extension. */
export const SHARED_TYPE_HEADER = "x-shared-type";
export const SHARED_AT_HEADER = "x-shared-at";
/** On every file: how many others in the same share were too big or not a photo or PDF. */
export const SHARED_LEFT_OUT_HEADER = "x-shared-left-out";
/** Long enough to sign in first; after that a forgotten share is dropped, not uploaded. */
export const SHARED_TTL_MS = 10 * 60 * 1000;

export type Share = { files: File[]; leftOut: number };

const isFresh = (response: Response | undefined, now: number): response is Response =>
  response !== undefined &&
  now - Number(response.headers.get(SHARED_AT_HEADER) ?? NaN) <= SHARED_TTL_MS;

/** Whether files shared in the last 10 minutes are waiting. Leaves them where they are. */
export async function hasSharedFiles(now = Date.now()): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    if (!(await caches.has(SHARED_CACHE))) return false;
    const cache = await caches.open(SHARED_CACHE);
    for (const request of await cache.keys()) {
      if (isFresh(await cache.match(request), now)) return true;
    }
  } catch {
    // Cache Storage is blocked here.
  }
  return false;
}

/**
 * Returns the files shared to the app in the last 10 minutes and deletes every stored share,
 * fresh or stale, so receipts don't linger on the device. Empty when nothing was shared or
 * Cache Storage is unavailable.
 */
export async function takeSharedFiles(now = Date.now()): Promise<Share> {
  const none = { files: [], leftOut: 0 };
  if (typeof caches === "undefined") return none;
  try {
    if (!(await caches.has(SHARED_CACHE))) return none;
    const cache = await caches.open(SHARED_CACHE);
    // Collect the responses and delete the cache before reading any body, so a crash while
    // reading a large file can't leave the same share to be read again on the next load.
    const responses: Response[] = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (isFresh(response, now)) responses.push(response);
    }
    await caches.delete(SHARED_CACHE);
    const files: File[] = [];
    for (const response of responses) {
      const type = response.headers.get(SHARED_TYPE_HEADER) ?? "";
      const name = fileName(response.headers.get(SHARED_NAME_HEADER), type);
      files.push(new File([await response.arrayBuffer()], name, { type }));
    }
    return { files, leftOut: Number(responses[0]?.headers.get(SHARED_LEFT_OUT_HEADER)) || 0 };
  } catch {
    return none;
  }
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "application/pdf": ".pdf",
};

/** The shared name, or "shared-receipt" with an extension guessed from the type (or none). */
export function fileName(encoded: string | null, type: string): string {
  try {
    if (encoded) return decodeURIComponent(encoded);
  } catch {
    // Malformed: fall through to the default.
  }
  return `shared-receipt${EXTENSIONS[type.toLowerCase()] ?? ""}`;
}

/** Deletes any stored share; called on sign-out so the next account never sees it. */
export async function clearSharedFiles(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(SHARED_CACHE).catch(() => false);
}
