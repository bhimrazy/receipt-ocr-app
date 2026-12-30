import type { Pixels } from "@receipt-ocr/vision";
import type { OutlineRequest, WorkerMessage } from "./outline-protocol";
import { createOutlineWorker } from "./outline-worker-core";

// The app's tsconfig has the DOM lib, not the worker one; this is the part of the worker scope used.
const scope = self as unknown as {
  postMessage(message: WorkerMessage): void;
  onmessage: ((event: MessageEvent<OutlineRequest>) => void) | null;
};

const canvases = new Map<string, OffscreenCanvas>();

function readPixels(bitmap: ImageBitmap, width: number, height: number): Pixels | null {
  const key = `${width}x${height}`;
  let canvas = canvases.get(key);
  if (!canvas) canvases.set(key, (canvas = new OffscreenCanvas(width, height)));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

const outline = createOutlineWorker<ImageBitmap>({
  // A separate chunk, so the classical checks never wait for ONNX Runtime to download.
  loadModel: () =>
    import("@receipt-ocr/ocr-local/corners-runtime")
      .then(({ loadCornerModel }) => loadCornerModel())
      .finally(() => scope.postMessage({ settled: true })),
  readPixels,
});

scope.onmessage = async (event) => {
  scope.postMessage(await outline.handle(event.data));
};
