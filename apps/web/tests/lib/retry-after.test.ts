import { describe, expect, it } from "vitest";
import { withRetryAfter } from "@/lib/retry-after";

describe("withRetryAfter", () => {
  it.each(["Retry-After", "X-Retry-After"])("copies %s into a 429's body", async (header) => {
    const limited = Response.json(
      { message: "Too many requests." },
      { status: 429, headers: { [header]: "900" } },
    );
    const response = await withRetryAfter(limited);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      message: "Too many requests.",
      retryAfterSeconds: 900,
    });
  });

  it("leaves every other response as it is", async () => {
    for (const response of [
      Response.json({ ok: true }, { headers: { "Retry-After": "900" } }),
      Response.json({ message: "Too many requests." }, { status: 429 }),
      Response.json({}, { status: 429, headers: { "Retry-After": "soon" } }),
    ]) {
      expect(await withRetryAfter(response)).toBe(response);
    }
  });

  it("still says how long to wait when the body isn't JSON", async () => {
    const response = await withRetryAfter(
      new Response("slow down", { status: 429, headers: { "X-Retry-After": "60" } }),
    );
    expect(await response.json()).toEqual({ retryAfterSeconds: 60 });
  });
});
