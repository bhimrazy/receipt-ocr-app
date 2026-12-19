// The on-device OCR (packages/ocr-local) run in Bun on a prepared image, for `bench:ocr --ocr-hint`
// and `hint-check.ts`. Free: no provider calls.
import path from "node:path";
import { identifierKey } from "@receipt-ocr/core/extraction-fields";
import { inputSize, readPage, SUMOOCR_TINY } from "@receipt-ocr/ocr-local";
import { loadModelFromDisk } from "@receipt-ocr/ocr-local/node";
import sharp from "sharp";

const MODEL_DIR = path.join(import.meta.dirname, "../../apps/web/public", SUMOOCR_TINY.baseUrl);

/** Loads the model once; the reader returns the text lines in reading order. */
export async function localReader() {
  const { engine, decoder } = await loadModelFromDisk(SUMOOCR_TINY, MODEL_DIR);
  return async (image: Uint8Array): Promise<string[]> => {
    const meta = await sharp(image).rotate().metadata();
    // Reduced as the app's worker reduces a page; sharp stands in for the canvas.
    const size = inputSize(meta.autoOrient.width, meta.autoOrient.height);
    const { data, info } = await sharp(image)
      .rotate()
      .resize(size.width, size.height, { fit: "fill" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const page = {
      data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
      width: info.width,
      height: info.height,
    };
    const result = await readPage(page, SUMOOCR_TINY, decoder, engine);
    return result.lines.map((line) => line.text);
  };
}

/** Fewest edits that turn `want` into some substring of `text` (Sellers' approximate match). */
export function substringDistance(want: string, text: string) {
  let prev = Array.from({ length: text.length + 1 }, () => 0);
  for (let i = 1; i <= want.length; i++) {
    const row = [i];
    for (let j = 1; j <= text.length; j++) {
      const cost = want[i - 1] === text[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j - 1]! + cost, prev[j]! + 1, row[j - 1]! + 1);
    }
    prev = row;
  }
  return Math.min(...prev);
}

/**
 * How well the OCR read an identifier such as the bill number: 1 minus the edit distance to the
 * best-matching stretch of any one line, over the identifier's length, on the scorer's
 * identifier key (case, spaces and punctuation ignored). `line` is that line's index, or -1.
 */
export function identifierAccuracy(want: string, lines: string[]) {
  const key = identifierKey(want);
  let best = { accuracy: 0, line: -1 };
  if (!key) return best;
  lines.forEach((text, line) => {
    const accuracy = Math.max(0, 1 - substringDistance(key, identifierKey(text)) / key.length);
    if (accuracy > best.accuracy) best = { accuracy, line };
  });
  return best;
}
