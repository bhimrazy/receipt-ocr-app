import { afterEach, describe, expect, it, vi } from "vitest";
import { contactOptedOut, sendEmail, subscribeContact, unsubscribeContact } from "../src/index";

/** The real SDK over a provider that never answers: only an aborted request ends. */
const stall = () =>
  vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );

/** Shortens the limits a thousandfold and returns the ones asked for. */
function shortenTimeouts() {
  const real = AbortSignal.timeout.bind(AbortSignal);
  const asked: number[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    asked.push(ms);
    return real(ms / 1000);
  });
  return asked;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a provider that never answers", () => {
  it("fails a contact call after 5 seconds and does nothing further", async () => {
    const config = { apiKey: "key", segmentId: "seg", log: () => {} };
    for (const call of [contactOptedOut, subscribeContact, unsubscribeContact]) {
      const fetch = stall();
      vi.stubGlobal("fetch", fetch);
      const asked = shortenTimeouts();
      expect(await call(config, "a@b.co")).toEqual({ ok: false, reason: "failed" });
      expect(asked).toEqual([5_000]);
      expect(fetch).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    }
  });

  it("fails a send that has a limit", async () => {
    vi.stubGlobal("fetch", stall());
    const asked = shortenTimeouts();
    const result = await sendEmail(
      { apiKey: "key", from: "x <noreply@example.com>", log: () => {} },
      { to: "a@b.co", subject: "s", html: "h", text: "t", timeoutMs: 5_000 },
    );
    expect(result).toMatchObject({ delivered: false, reason: "failed" });
    expect(asked).toEqual([5_000]);
  });
});
