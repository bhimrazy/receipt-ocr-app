import { ImageReadError, inputSize } from "@receipt-ocr/ocr-local";

/**
 * The bitmap's pixels, drawn no larger than the pipeline's input cap: a full phone photo would
 * cost far more memory, and iOS refuses canvases over about 16.7 MP.
 */
export function pixels(bitmap: ImageBitmap) {
  const size = inputSize(bitmap.width, bitmap.height);
  try {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new ImageReadError();
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const image = context.getImageData(0, 0, size.width, size.height);
    return { data: image.data, width: image.width, height: image.height };
  } catch (error) {
    throw error instanceof ImageReadError ? error : new ImageReadError();
  }
}
