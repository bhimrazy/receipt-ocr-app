import { beforeEach, describe, expect, it, vi } from "vitest";

const limiter = vi.hoisted(() => ({ allowed: true, keys: [] as string[] }));
const origin = vi.hoisted(() => ({ same: true }));
const specs = vi.hoisted(() => [] as Record<string, unknown>[]);
const events = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("@receipt-ocr/core", () => ({
  hitRateLimit: (key: string) => ({ key }),
}));
vi.mock("@/lib/env", () => ({ newsletterSecrets: () => ["test-secret"] }));
vi.mock("@/lib/runtime", () => ({
  runtime: {
    runPromise: async ({ key }: { key: string }) => {
      limiter.keys.push(key);
      return { allowed: limiter.allowed, retryAfterSeconds: 120 };
    },
  },
}));
vi.mock("@/lib/http", () => ({
  clientIp: () => "1.1.1.1",
  crossOriginResponse: () =>
    origin.same ? null : Response.json({ error: "Cross-origin request rejected" }, { status: 403 }),
  withRequestEvent: (
    spec: Record<string, unknown>,
    handler: (r: Request, c: unknown, e: Record<string, unknown>) => unknown,
  ) => {
    specs.push(spec);
    return (request: Request, context?: unknown) => {
      const event: Record<string, unknown> = { event: spec.event };
      events.push(event);
      return handler(request, context, event);
    };
  },
}));

const { POST } = await import("@/app/api/interest/route");

const answer = { question: "on_device_v1", surface: "pricing" };
const json = (body: unknown) =>
  new Request("https://app.example/api/interest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const form = (fields: Record<string, string>) =>
  new Request("https://app.example/api/interest", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
const lastEvent = () => events.at(-1)!;

beforeEach(() => {
  limiter.allowed = true;
  limiter.keys.length = 0;
  origin.same = true;
  events.length = 0;
});

describe("POST /api/interest", () => {
  it("is one interest.answer event that sampling never drops", () => {
    expect(specs[0]).toEqual({ event: "interest.answer", route: "/api/interest" });
  });

  it("records an answer and reason as the event's interest group, and nothing about the caller", async () => {
    const res = await POST(json({ ...answer, answer: "required", reason: "offline" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(lastEvent()).toEqual({
      event: "interest.answer",
      status_code: 200,
      outcome: "success",
      interest: { ...answer, answer: "required", reason: "offline" },
    });
    expect(limiter.keys).toHaveLength(1);
    expect(limiter.keys[0]).toMatch(/^interest:[0-9a-f]{64}$/);
    expect(limiter.keys[0]).not.toContain("1.1.1.1");
  });

  it("answers 400 to codes outside the closed lists, and logs none of them", async () => {
    for (const body of [
      { ...answer, answer: "anything else" },
      { ...answer, answer: "nice", reason: "offline" },
      { ...answer, answer: "required", reason: "free text here" },
      { ...answer, answer: "nice", email: "a@b.co" },
      [answer],
      "not json",
    ]) {
      const res = await POST(json(body));
      expect(res.status).toBe(400);
      expect(lastEvent().interest).toBeUndefined();
    }
  });

  it("rate-limits per IP with Retry-After, before reading the body", async () => {
    limiter.allowed = false;
    const res = await POST(json({ ...answer, answer: "nice" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(await res.json()).toEqual({
      error: "Too many answers from this network. Try again in 10 minutes.",
    });
    expect(lastEvent()).toMatchObject({ outcome: "rate_limited", status_code: 429 });
    expect(lastEvent().interest).toBeUndefined();
  });

  it("rejects a cross-origin post", async () => {
    origin.same = false;
    const res = await POST(json({ ...answer, answer: "nice" }));
    expect(res.status).toBe(403);
    expect(limiter.keys).toHaveLength(0);
  });

  it("drops a filled honeypot without recording the answer", async () => {
    const res = await POST(json({ ...answer, answer: "nice", company: "Bot Inc" }));
    expect(res.status).toBe(200);
    expect(lastEvent()).toMatchObject({ outcome: "honeypot_dropped" });
    expect(lastEvent().interest).toBeUndefined();
  });

  it("refuses a body over the cap", async () => {
    const res = await POST(json({ ...answer, answer: "nice", pad: "x".repeat(70_000) }));
    expect(res.status).toBe(413);
  });

  it("takes the form post made without JavaScript and sends the visitor back to the page", async () => {
    const res = await POST(form({ ...answer, answer: "not_important", company: "" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/pricing#interest-thanks");
    expect(lastEvent()).toMatchObject({
      outcome: "success",
      status_code: 303,
      interest: { ...answer, answer: "not_important" },
    });

    const bad = await POST(form({ ...answer, answer: "maybe" }));
    expect(bad.status).toBe(303);
    expect(bad.headers.get("Location")).toBe("/pricing#interest-failed");
    expect(lastEvent()).toMatchObject({ outcome: "invalid_answer", status_code: 400 });

    limiter.allowed = false;
    const limited = await POST(form({ ...answer, answer: "nice" }));
    expect(limited.headers.get("Location")).toBe("/pricing#interest-limited");
  });
});
