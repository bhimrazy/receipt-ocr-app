import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldPrefetch } from "@/lib/capture/corner-prefetch";

const phone = { coarsePointer: true, modelRuns: true };

describe("shouldPrefetch", () => {
  it("prefetches on a touch device on a 4g-class Wi-Fi, Ethernet or unreported connection", () => {
    for (const type of ["wifi", "ethernet", "unknown", undefined]) {
      expect(shouldPrefetch({ ...phone, connection: { type, effectiveType: "4g" } })).toBe(true);
    }
  });

  it("never prefetches on cellular, below 4g, with Save-Data, or where the browser says nothing", () => {
    const fast = { effectiveType: "4g" };
    expect(shouldPrefetch({ ...phone, connection: { ...fast, type: "cellular" } })).toBe(false);
    expect(shouldPrefetch({ ...phone, connection: { type: "wifi", effectiveType: "3g" } })).toBe(
      false,
    );
    expect(shouldPrefetch({ ...phone, connection: { ...fast, saveData: true } })).toBe(false);
    // Safari has no navigator.connection: it loads the model when the camera opens instead.
    expect(shouldPrefetch({ ...phone, connection: undefined })).toBe(false);
  });

  it("never prefetches on a desktop or where the model cannot run", () => {
    const fast = { effectiveType: "4g" };
    expect(shouldPrefetch({ coarsePointer: false, modelRuns: true, connection: fast })).toBe(false);
    expect(shouldPrefetch({ coarsePointer: true, modelRuns: false, connection: fast })).toBe(false);
  });
});

describe("prefetchCornerModel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** A fresh module (the once-a-page flag resets) on a fast touch device with idle callbacks. */
  async function setup(marker: string | null = null) {
    vi.resetModules();
    vi.doMock("@receipt-ocr/ocr-local", async (original) => ({
      ...(await original<typeof import("@receipt-ocr/ocr-local")>()),
      unsupportedReason: () => null,
    }));
    const idle: (() => void)[] = [];
    const cancelIdle = vi.fn();
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: true }),
      requestIdleCallback: (fn: () => void) => idle.push(fn),
      cancelIdleCallback: cancelIdle,
      setTimeout,
      clearTimeout,
    });
    vi.stubGlobal("navigator", { connection: { effectiveType: "4g", type: "wifi" }, locks: {} });
    vi.stubGlobal("localStorage", { getItem: () => marker });
    vi.stubGlobal("location", { href: "https://app.test/app/upload" });
    const fetch = vi.fn(async () => new Response("bytes"));
    vi.stubGlobal("fetch", fetch);
    const mod = await import("@/lib/capture/corner-prefetch");
    return { ...mod, idle, cancelIdle, fetch };
  }

  it("fetches the model and the runtime once, at low priority, when the page is idle", async () => {
    const { prefetchCornerModel, idle, fetch } = await setup();
    prefetchCornerModel();
    expect(fetch).not.toHaveBeenCalled();
    idle[0]!();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("model.onnx"), { priority: "low" });
    // A later mount of the upload panel fetches nothing more.
    prefetchCornerModel();
    expect(idle).toHaveLength(1);
  });

  it("fetches nothing when the model is switched off", async () => {
    vi.stubEnv("NEXT_PUBLIC_CORNER_MODEL", "off");
    const { prefetchCornerModel, idle } = await setup();
    prefetchCornerModel();
    expect(idle).toHaveLength(0);
  });

  it("fetches nothing on a device where loading the model ended the page", async () => {
    const { modelVersion } = await import("@/lib/capture/model-load-guard");
    const { prefetchCornerModel, idle } = await setup(
      JSON.stringify({ version: modelVersion(), at: Date.now(), deaths: 1 }),
    );
    prefetchCornerModel();
    expect(idle).toHaveLength(0);
  });

  it("cancels a prefetch that has not started", async () => {
    const { prefetchCornerModel, idle, cancelIdle, fetch } = await setup();
    const cancel = prefetchCornerModel();
    cancel();
    expect(cancelIdle).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(idle).toHaveLength(1);
  });

  it("does nothing once the camera's worker has asked for the model itself", async () => {
    const { prefetchCornerModel, cornerModelRequested, idle, fetch } = await setup();
    prefetchCornerModel();
    cornerModelRequested();
    idle[0]!();
    expect(fetch).not.toHaveBeenCalled();
    prefetchCornerModel();
    expect(idle).toHaveLength(1);
  });
});
