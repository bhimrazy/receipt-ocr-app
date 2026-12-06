import { describe, expect, it } from "vitest";
import { shouldPrefetch } from "@/lib/capture/corner-prefetch";

const phone = { coarsePointer: true, modelRuns: true };

describe("shouldPrefetch", () => {
  it("prefetches on a touch device on Wi-Fi or a 4G-class connection", () => {
    expect(shouldPrefetch({ ...phone, connection: { effectiveType: "4g" } })).toBe(true);
    expect(shouldPrefetch({ ...phone, connection: { type: "wifi", effectiveType: "3g" } })).toBe(
      true,
    );
  });

  it("never prefetches with Save-Data, on a slow connection, or where the browser says nothing", () => {
    expect(shouldPrefetch({ ...phone, connection: { effectiveType: "4g", saveData: true } })).toBe(
      false,
    );
    expect(shouldPrefetch({ ...phone, connection: { effectiveType: "3g" } })).toBe(false);
    // Safari has no navigator.connection: it loads the model when the camera opens instead.
    expect(shouldPrefetch({ ...phone, connection: undefined })).toBe(false);
  });

  it("never prefetches on a desktop or where the model cannot run", () => {
    const fast = { effectiveType: "4g" };
    expect(shouldPrefetch({ coarsePointer: false, modelRuns: true, connection: fast })).toBe(false);
    expect(shouldPrefetch({ coarsePointer: true, modelRuns: false, connection: fast })).toBe(false);
  });
});
