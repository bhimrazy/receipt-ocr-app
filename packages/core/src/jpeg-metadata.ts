const EOI = 0xd9;
const SOS = 0xda;
const COMMENT = 0xfe;

/** Segments with no length: TEM, and the restart markers inside a scan. */
const standsAlone = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);

/** The application segments a decoder needs for size and colour; every other one is metadata. */
const NEEDED: Record<number, string> = { 0xe0: "JFIF\0", 0xe2: "ICC_PROFILE\0", 0xee: "Adobe" };

const isMetadata = (marker: number, payload: Uint8Array) => {
  if (marker === COMMENT) return true;
  if (marker < 0xe0 || marker > 0xef) return false;
  const id = NEEDED[marker];
  return !id || String.fromCharCode(...payload.subarray(0, id.length)) !== id;
};

/**
 * The JPEG without its metadata: EXIF (location, camera, embedded preview), XMP, IPTC, comments,
 * and anything after the image, where phones append a second photo or a video. The picture isn't
 * re-encoded. Null when the segments can't be followed to the end of the image.
 */
export function withoutJpegMetadata(data: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  const out = new Uint8Array(data.length);
  let length = 0;
  const copy = (start: number, end: number) => {
    out.set(data.subarray(start, end), length);
    length += end - start;
  };
  copy(0, 2);
  let at = 2;
  while (at + 1 < data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === EOI) {
      copy(at, at + 2);
      return out.slice(0, length);
    }
    if (standsAlone(marker)) {
      copy(at, at + 2);
      at += 2;
      continue;
    }
    if (marker < 0xc0 || at + 4 > data.length) return null;
    const size = (data[at + 2]! << 8) | data[at + 3]!;
    let end = at + 2 + size;
    if (size < 2 || end > data.length) return null;
    // A scan's compressed data runs to the next marker; in it, 0xFF is followed by 0 or a restart.
    if (marker === SOS) {
      for (;;) {
        end = data.indexOf(0xff, end);
        if (end === -1) return null;
        const next = data[end + 1];
        if (next !== 0 && !(next !== undefined && next >= 0xd0 && next <= 0xd7)) break;
        end += 2;
      }
    }
    if (!isMetadata(marker, data.subarray(at + 4, end))) copy(at, end);
    at = end;
  }
  return null;
}
