import type { ModelFile } from "./models";

export class ModelIntegrityError extends Error {
  constructor(readonly file: string) {
    super(`checksum mismatch for ${file}`);
    this.name = "ModelIntegrityError";
  }
}

/** The model returned a tensor of another shape than the descriptor implies. */
export class ModelShapeError extends Error {
  constructor(readonly model: "det" | "rec") {
    super(`unexpected ${model} output shape`);
    this.name = "ModelShapeError";
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Fetches a model file and refuses it unless its SHA-256 matches the descriptor. A mismatch is
 * retried once past the HTTP cache, in case a cached copy was cut short or went stale.
 */
export async function fetchVerified(
  baseUrl: string,
  file: ModelFile,
  fetchFn: typeof fetch = fetch,
): Promise<ArrayBuffer> {
  const url = new URL(file.name, new URL(baseUrl, globalThis.location?.href));
  for (const cache of ["default", "reload"] as const) {
    const res = await fetchFn(url, { cache });
    if (!res.ok) throw new Error(`fetching ${file.name} failed with ${res.status}`);
    const bytes = await res.arrayBuffer();
    if ((await sha256Hex(bytes)) === file.sha256) return bytes;
  }
  throw new ModelIntegrityError(file.name);
}

/** The detector maps a `1 x 3 x h x w` input to a `1 x 1 x h x w` probability map. */
export function checkDetectorOutput(dims: readonly number[], length: number, w: number, h: number) {
  if (length !== w * h || dims.at(-1) !== w || dims.at(-2) !== h) throw new ModelShapeError("det");
}

/** The recogniser maps a line to `1 x steps x classes`, one column per character class. */
export function checkRecogniserOutput(dims: readonly number[], length: number, classes: number) {
  if (dims.length !== 3 || dims[2] !== classes || length !== dims[1]! * classes) {
    throw new ModelShapeError("rec");
  }
}
