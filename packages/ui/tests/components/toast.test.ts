import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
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

  it("can't be talked out of the error priority", () => {
    // `priority` isn't in NotifyOptions; this guards a cast that slips it in.
    const options = { priority: "low" } as unknown as Parameters<typeof toastOptions>[2];
    expect(toastOptions("error", "Failed", options).priority).toBe("high");
  });
});

// The rule lives in toastOptions; a direct toast.add() would skip it.
describe("app code", () => {
  const webRoot = path.resolve(import.meta.dirname, "../../../../apps/web");
  const files = ["app", "components", "lib"].flatMap((dir) =>
    readdirSync(path.join(webRoot, dir), { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map((entry) => path.join(entry.parentPath, entry.name)),
  );

  it("shows toasts through notify, never toast.add or toast.update", () => {
    const offenders = files.filter((file) =>
      /\btoast\.(?:add|update|promise)\(/.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(webRoot, file))).toEqual([]);
  });
});
