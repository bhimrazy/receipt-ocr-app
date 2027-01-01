import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiRequest,
  isNetworkFailure,
  NETWORK_ERROR,
  OFFLINE_MESSAGE,
  settle,
  settleAction,
  UNEXPECTED_ERROR,
  UNEXPECTED_MESSAGE,
} from "@/lib/api-request";
import { reportCaughtError } from "@/lib/telemetry/client-errors";

vi.mock("@/lib/telemetry/client-errors", () => ({ reportCaughtError: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(reportCaughtError).mockClear();
});

describe("apiRequest", () => {
  it("resolves with the connection message when the request never reaches the server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(await apiRequest("/api/receipts/r1", "PATCH", { merchant: "x" })).toEqual({
      ok: false,
      error: OFFLINE_MESSAGE,
    });
  });

  it("gives the route's error, else the caller's fallback", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: "Total must be a number" }, { status: 400 }))
      .mockResolvedValueOnce(new Response("<html>", { status: 502 }));
    vi.stubGlobal("fetch", fetch);
    expect(await apiRequest("/x", "PATCH", {}, "Couldn't save.")).toEqual({
      ok: false,
      error: "Total must be a number",
    });
    expect(await apiRequest("/x", "DELETE", undefined, "Couldn't delete.")).toEqual({
      ok: false,
      error: "Couldn't delete.",
    });
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: "DELETE", body: undefined });
  });

  it("keeps the kind of a refusal, so the caller can offer the latest version", async () => {
    const answer = Response.json({ error: "Changed", kind: "changed" }, { status: 409 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer));
    expect(await apiRequest("/x", "PATCH", {})).toEqual({
      ok: false,
      error: "Changed",
      kind: "changed",
    });
  });

  it("keeps the code of a refusal, so the caller can ask for a fresh check", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "No", code: "STEP_UP_REQUIRED" }, { status: 403 }),
        ),
    );
    expect(await apiRequest("/x", "POST", {})).toEqual({
      ok: false,
      error: "No",
      code: "STEP_UP_REQUIRED",
    });
  });

  it("sends a JSON body and returns the parsed reply", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    expect(await apiRequest("/x", "PATCH", { tip: "1" })).toEqual({ ok: true, data: { ok: true } });
    expect(fetch).toHaveBeenCalledWith("/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"tip":"1"}',
    });
  });
});

describe("settle", () => {
  it("passes a Better Auth result through, refusal or not", async () => {
    const refused = { data: null, error: { code: "INVALID_TOKEN", status: 400 } };
    expect(await settle(Promise.resolve(refused))).toBe(refused);
    expect(await settle(Promise.resolve({ data: { ok: true }, error: null }))).toEqual({
      data: { ok: true },
      error: null,
    });
  });

  it("turns a thrown network error into the connection message", async () => {
    expect(await settle(Promise.reject(new TypeError("Failed to fetch")))).toEqual({
      data: null,
      error: { code: NETWORK_ERROR, message: OFFLINE_MESSAGE, status: 0, statusText: "" },
    });
    expect(reportCaughtError).not.toHaveBeenCalled();
  });

  it("reports any other throw and gives the generic message, not the offline one", async () => {
    const bug = new RangeError("bad state");
    expect(await settle(Promise.reject(bug))).toEqual({
      data: null,
      error: { code: UNEXPECTED_ERROR, message: UNEXPECTED_MESSAGE, status: 0, statusText: "" },
    });
    expect(reportCaughtError).toHaveBeenCalledWith(bug);
  });
});

describe("isNetworkFailure", () => {
  it("knows each browser's fetch failure, and nothing else while online", () => {
    for (const message of [
      "Failed to fetch",
      "NetworkError when attempting to fetch resource.",
      "Load failed",
      "The network connection was lost.",
      "The Internet connection appears to be offline.",
      "fetch failed",
    ])
      expect(isNetworkFailure(new TypeError(message))).toBe(true);
    expect(isNetworkFailure(new TypeError("x is not a function"))).toBe(false);
    expect(isNetworkFailure(new Error("Failed to fetch"))).toBe(false);
  });

  it("counts any throw as a network failure while the browser is offline", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(isNetworkFailure(new Error("An unexpected response"))).toBe(true);
  });
});

describe("settleAction", () => {
  it("passes the action's answer through and turns a throw into a refusal", async () => {
    expect(await settleAction(Promise.resolve({ ok: true as const }))).toEqual({ ok: true });
    expect(await settleAction(Promise.reject(new TypeError("Failed to fetch")))).toEqual({
      ok: false,
      error: OFFLINE_MESSAGE,
    });
  });

  it("does not call an unexpected server response offline", async () => {
    const thrown = new Error("An unexpected response was received from the server.");
    expect(await settleAction(Promise.reject(thrown))).toEqual({
      ok: false,
      error: UNEXPECTED_MESSAGE,
    });
    expect(reportCaughtError).toHaveBeenCalledWith(thrown);
  });
});
