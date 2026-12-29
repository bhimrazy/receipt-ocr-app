import { describe, expect, it, vi } from "vitest";
import { downloadThenCount } from "@/lib/download-then-count";

describe("downloadThenCount", () => {
  it("saves the file at once, before and without waiting for the count", () => {
    const steps: string[] = [];
    downloadThenCount(
      () => steps.push("download"),
      () => {
        steps.push("count");
        return new Promise(() => {});
      },
    );
    expect(steps).toEqual(["download"]);
  });

  it("drops a count that rejects or throws", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const download = vi.fn();
    downloadThenCount(download, () => Promise.reject(new Error("offline")));
    downloadThenCount(download, () => {
      throw new Error("no such action");
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(download).toHaveBeenCalledTimes(2);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
