import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renewalDueIn, watchRenewal } from "@/lib/session-renewal";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("renewalDueIn", () => {
  const now = Date.now();
  const session = (daysLeft: number) => ({ expiresAt: new Date(now + daysLeft * DAY) });

  it("is a day after the last renewal, and now once that has passed", () => {
    expect(renewalDueIn({ session: session(6.5), needsRefresh: false }, now)).toBe(DAY / 2);
    expect(renewalDueIn({ session: session(2), needsRefresh: true }, now)).toBe(0);
  });

  it("is never for a session Better Auth doesn't renew, or an impersonation", () => {
    expect(renewalDueIn({ session: session(2) }, now)).toBeNull();
    const impersonation = { ...session(2), impersonatedBy: "admin" };
    expect(renewalDueIn({ session: impersonation, needsRefresh: true }, now)).toBeNull();
  });
});

describe("watchRenewal", () => {
  let hidden = false;
  let visibilityChanged = () => {};
  const renew = vi.fn(async () => {});
  const watch = (dueInMs: number) =>
    watchRenewal({
      dueInMs,
      isHidden: () => hidden,
      onVisibilityChange: (listener) => {
        visibilityChanged = listener;
        return () => (visibilityChanged = () => {});
      },
      renew,
    });
  const show = (visible: boolean) => {
    hidden = !visible;
    visibilityChanged();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    renew.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => void vi.useRealTimers());

  it("waits until it is due, then renews once a day while the page stays open", async () => {
    watch(HOUR);
    show(false);
    show(true);
    await vi.advanceTimersByTimeAsync(HOUR - 1);
    expect(renew).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(renew).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DAY - 1);
    expect(renew).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it("renews when an app left in the background for days is opened again", async () => {
    watch(HOUR);
    show(false);
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(renew).not.toHaveBeenCalled();
    show(true);
    show(false);
    show(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it("tries a failed call again after an hour, not on every return", async () => {
    renew.mockRejectedValueOnce(new Error("offline"));
    watch(0);
    await vi.advanceTimersByTimeAsync(HOUR - 1);
    show(false);
    show(true);
    expect(renew).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it("stops after cleanup, even with a call on its way", async () => {
    const stop = watch(0);
    stop();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(renew).toHaveBeenCalledTimes(1);
  });
});
