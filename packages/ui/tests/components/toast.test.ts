import { describe, expect, it } from "vitest";
import { TOAST_TIMEOUT, toastOptions } from "@receipt-ocr/ui/components/toast";

describe("toastOptions", () => {
  it("announces errors at once and keeps them until dismissed", () => {
    expect(toastOptions("error", "Couldn't retry")).toMatchObject({
      type: "error",
      priority: "high",
      timeout: TOAST_TIMEOUT.sticky,
    });
  });

  it("announces success, info and warnings politely", () => {
    for (const type of ["success", "info", "warning", "loading"] as const) {
      expect(toastOptions(type, "Done").priority).toBe("low");
    }
  });

  it("gives plain confirmations the short timeout", () => {
    expect(toastOptions("success", "Saved plan limits").timeout).toBe(TOAST_TIMEOUT.short);
    expect(toastOptions("info", "No changes to save").timeout).toBe(TOAST_TIMEOUT.short);
  });

  it("gives warnings and toasts with an action time to act", () => {
    expect(toastOptions("warning", "Skipped a.jpg").timeout).toBe(TOAST_TIMEOUT.long);
    const undo = toastOptions("success", "Marked as not a duplicate", {
      actionProps: { children: "Undo" },
    });
    expect(undo.timeout).toBe(TOAST_TIMEOUT.long);
  });

  it("keeps a loading toast up until it is updated", () => {
    expect(toastOptions("loading", "Turning on Pro").timeout).toBe(TOAST_TIMEOUT.sticky);
  });

  it("passes an id through, so a repeated failure updates one toast in place", () => {
    expect(toastOptions("error", "Couldn't retry the scan", { id: "retry-1" }).id).toBe("retry-1");
  });

  it("can't be talked out of the error priority", () => {
    // `priority` isn't in NotifyOptions; this guards a cast that slips it in.
    const options = { priority: "low" } as unknown as Parameters<typeof toastOptions>[2];
    expect(toastOptions("error", "Failed", options).priority).toBe("high");
  });
});
