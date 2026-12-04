import { afterEach, describe, expect, it, vi } from "vitest";
import { loadForCheck } from "@/lib/capture/render";

type Bitmap = { width: number; height: number; close: ReturnType<typeof vi.fn> };

/** A photo of `natural` size; the engine decodes it to `decoded(options)`. */
function stubBrowser(
  natural: { width: number; height: number } | null,
  decoded: (options?: ImageBitmapOptions) => { width: number; height: number },
) {
  const made: Bitmap[] = [];
  const calls: (ImageBitmapOptions | undefined)[] = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = natural?.width ?? 0;
      naturalHeight = natural?.height ?? 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        if (value) queueMicrotask(() => (natural ? this.onload?.() : this.onerror?.()));
      }
    },
  );
  vi.stubGlobal("createImageBitmap", async (_blob: Blob, options?: ImageBitmapOptions) => {
    calls.push(options);
    const bitmap = { ...decoded(options), close: vi.fn() };
    made.push(bitmap);
    return bitmap;
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  return { made, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const blob = new Blob(["x"]);

describe("loadForCheck", () => {
  it("decodes a big photo down to a long side of about 1024", async () => {
    const { calls } = stubBrowser({ width: 4032, height: 3024 }, (o) => ({
      width: o?.resizeWidth ?? 4032,
      height: o?.resizeHeight ?? 3024,
    }));
    const bitmap = await loadForCheck(blob);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ resizeWidth: 1024, resizeHeight: 768 });
    expect([bitmap.width, bitmap.height]).toEqual([1024, 768]);
  });

  it("decodes a small photo as it is", async () => {
    const { calls } = stubBrowser({ width: 800, height: 600 }, () => ({ width: 800, height: 600 }));
    const bitmap = await loadForCheck(blob);
    expect(calls[0]).toEqual({ imageOrientation: "from-image" });
    expect(bitmap.width).toBe(800);
  });

  it("redoes the decode when the engine resized before turning the photo upright", async () => {
    // An engine that resizes to the given size and then turns the photo returns it swapped.
    const { made, calls } = stubBrowser({ width: 3000, height: 4000 }, (o) => ({
      width: o!.resizeHeight!,
      height: o!.resizeWidth!,
    }));
    const bitmap = await loadForCheck(blob);
    expect(calls).toHaveLength(2);
    expect(made[0]!.close).toHaveBeenCalledOnce();
    expect([bitmap.width, bitmap.height]).toEqual([768, 1024]);
  });

  it("refuses, closing the bitmap, when the engine could only decode at full size", async () => {
    const { made } = stubBrowser(null, () => ({ width: 4032, height: 3024 }));
    await expect(loadForCheck(blob)).rejects.toThrow(/too large/);
    expect(made[0]!.close).toHaveBeenCalledOnce();
  });

  it("refuses a resize the engine ignored", async () => {
    const { made } = stubBrowser({ width: 4032, height: 3024 }, () => ({
      width: 4032,
      height: 3024,
    }));
    await expect(loadForCheck(blob)).rejects.toThrow(/too large/);
    expect(made[0]!.close).toHaveBeenCalledOnce();
  });
});
