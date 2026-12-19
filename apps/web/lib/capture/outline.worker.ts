import { detectQuad, type Detection } from "@receipt-ocr/vision";

/** Runs `detectQuad` on a frame the page already shrank to the detector's size. */
export type OutlineRequest = { bitmap: ImageBitmap };
export type OutlineReply = Detection | null;

// The app's tsconfig has the DOM lib, not the worker one; this is the part of the worker scope used.
const scope = self as unknown as {
  postMessage(message: OutlineReply): void;
  onmessage: ((event: MessageEvent<OutlineRequest>) => void) | null;
};

scope.onmessage = (event) => {
  const { bitmap } = event.data;
  let reply: OutlineReply = null;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0);
      reply = detectQuad(ctx.getImageData(0, 0, canvas.width, canvas.height));
    }
  } catch {
    // No outline this check; the page asks again on the next tick.
  } finally {
    bitmap.close();
  }
  scope.postMessage(reply);
};
