import { beforeEach, describe, expect, it, vi } from "vitest";
import { watchAppOpened } from "@/lib/app-opened";

let hidden = false;
let day = "2026-12-29";
let visibilityChanged = () => {};
const record = vi.fn(async () => {});

const watch = () =>
  watchAppOpened({
    isHidden: () => hidden,
    onVisibilityChange: (listener) => {
      visibilityChanged = listener;
      return () => (visibilityChanged = () => {});
    },
    record,
    today: () => day,
  });

beforeEach(() => {
  hidden = false;
  day = "2026-12-29";
  record.mockReset();
  record.mockResolvedValue(undefined);
});

describe("watchAppOpened", () => {
  it("records once a day, however often the app is switched to", () => {
    watch();
    visibilityChanged();
    visibilityChanged();
    expect(record).toHaveBeenCalledTimes(1);
    day = "2026-12-30";
    visibilityChanged();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("waits for a tab opened in the background to be looked at", () => {
    hidden = true;
    watch();
    expect(record).not.toHaveBeenCalled();
    hidden = false;
    visibilityChanged();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("tries again on the next return after a failed call, and stops after cleanup", async () => {
    record.mockRejectedValueOnce(new Error("offline"));
    const stop = watch();
    await Promise.resolve();
    await Promise.resolve();
    visibilityChanged();
    expect(record).toHaveBeenCalledTimes(2);
    stop();
    day = "2026-12-30";
    visibilityChanged();
    expect(record).toHaveBeenCalledTimes(2);
  });
});
