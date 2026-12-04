/**
 * One descriptor per on-device OCR model: where its files are served, their checksums, and the
 * input and decoding rules the pipeline reads. The pipeline knows PP-OCR-family models (a DB text
 * detector plus a CTC line recogniser); a second such model is a second descriptor, not new code.
 */

export type ModelFile = {
  /** Path under the descriptor's `baseUrl`. */
  name: string;
  bytes: number;
  /** Lowercase hex SHA-256 of the file as served. */
  sha256: string;
};

export type ModelDescriptor = {
  id: string;
  /** Upstream release, for the notices page and telemetry. */
  version: string;
  source: { repo: string; revision: string };
  licence: string;
  /** Scripts the recogniser's character set covers (ISO 15924 names). */
  scripts: string[];
  /** Same-origin, versioned and immutable: a new model or release gets a new path. */
  baseUrl: string;
  files: { det: ModelFile; rec: ModelFile; classes: ModelFile };
  det: {
    /** The page's long side is scaled down (never up) to this. */
    maxSide: number;
    maxPixels: number;
    /** Each input side is rounded to a multiple of this. */
    multiple: number;
    /** Pixel probability above which a pixel counts as text. */
    thresh: number;
    /** Mean probability inside a box below which the box is dropped. */
    boxThresh: number;
    unclipRatio: number;
    /** Boxes with a side shorter than this (detector pixels) are dropped. */
    minSize: number;
  };
  rec: {
    /** Line crops are scaled to this height. */
    height: number;
    /** Input columns per output time step. */
    timeStride: number;
    blank: number;
    /** Lines whose mean character confidence is below this are dropped. */
    textScore: number;
    /** Multiplies the space class's probability before the argmax (0 or 1 turns it off). */
    spaceBias: number;
  };
  /** Both models take `x * scale + offset` per channel, in this channel order. */
  input: { order: "bgr" | "rgb"; scale: number; offset: number };
};

/**
 * SumoOCR tiny 1.0.0 (Docsumo, Apache-2.0, from PaddleOCR PP-OCRv6 tiny): 758 Latin-script
 * classes, blank at 0 and space last. Defaults are `SumoOCR.__init__`'s, with orientation,
 * box levelling and the adaptive second detector pass left out.
 */
export const SUMOOCR_TINY: ModelDescriptor = {
  id: "sumoocr-tiny",
  version: "1.0.0",
  source: { repo: "https://github.com/docsumo/sumoOCR-tiny", revision: "09471fb" },
  licence: "Apache-2.0",
  scripts: ["Latn"],
  baseUrl: "/ocr/sumoocr-tiny-1.0.0-09471fb/",
  files: {
    det: {
      name: "det.onnx",
      bytes: 752_617,
      sha256: "78bed24595282cb897e1cd51e09fb620b85a0f8a7551d81cd640c49e933bf86e",
    },
    rec: {
      name: "rec.onnx",
      bytes: 1_148_133,
      sha256: "8db35a6113fab67651cda4f146899ca8fc4a0475d95f324b03964ec6519d2d2d",
    },
    classes: {
      name: "rec.classes.json",
      bytes: 4_691,
      sha256: "f0535c555ba12fea4620ebcaf6fa44d84f7870322db28645d59bfd5292c8aeaa",
    },
  },
  det: {
    maxSide: 1280,
    maxPixels: 6e6,
    multiple: 32,
    thresh: 0.3,
    boxThresh: 0.4,
    unclipRatio: 1.6,
    minSize: 3,
  },
  rec: { height: 40, timeStride: 4, blank: 0, textScore: 0.85, spaceBias: 2 },
  input: { order: "bgr", scale: 2 / 255, offset: -1 },
};
