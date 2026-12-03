import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiRequest,
  NETWORK_ERROR,
  OFFLINE_MESSAGE,
  settle,
  settleAction,
} from "@/lib/api-request";

afterEach(() => vi.unstubAllGlobals());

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
  });
});

describe("settleAction", () => {
  it("passes the action's answer through and turns a throw into a refusal", async () => {
    expect(await settleAction(Promise.resolve({ ok: true as const }))).toEqual({ ok: true });
    expect(await settleAction(Promise.reject(new Error("An unexpected response")))).toEqual({
      ok: false,
      error: OFFLINE_MESSAGE,
    });
  });
});
