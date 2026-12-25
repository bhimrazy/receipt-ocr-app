import { beforeEach, describe, expect, it, vi } from "vitest";

const lists = vi.hoisted(() => ({ on: new Set<string>(["product_updates", "on_device"]) }));
const requested = vi.hoisted(() => [] as { email: string; list: string }[]);
const events = vi.hoisted(() => [] as Record<string, unknown>[]);
const limiterKeys = vi.hoisted(() => [] as string[]);

vi.mock("@receipt-ocr/core", () => ({
  NEWSLETTER_LISTS: ["product_updates", "on_device"],
  hitRateLimit: (key: string) => {
    limiterKeys.push(key);
    return { limit: true };
  },
  isNewsletterEmail: (email: string) => email.includes("@"),
  requestNewsletterSubscription: (email: string, list: string) => {
    requested.push({ email, list });
    return { pipe: () => ({ request: true }) };
  },
}));
vi.mock("@/lib/runtime", () => ({
  runtime: {
    runPromise: async (effect: { request?: boolean }) =>
      effect.request ? "confirm_sent" : { allowed: true, retryAfterSeconds: 0 },
  },
}));
vi.mock("@/lib/env", () => ({
  newsletterEnabled: true,
  newsletterSecrets: () => ["test-secret"],
  newsletterListEnabled: (list: string) => lists.on.has(list),
}));
vi.mock("@/lib/newsletter", () => ({ NewsletterGatewayLive: {} }));
vi.mock("@/lib/turnstile", () => ({ checkTurnstile: async () => ({ ok: true }) }));
vi.mock("@/lib/http", () => ({
  clientIp: () => "1.1.1.1",
  crossOriginResponse: () => null,
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  withRequestEvent: (
    _spec: unknown,
    handler: (r: Request, c: unknown, e: Record<string, unknown>) => unknown,
  ) => {
    return (request: Request, context?: unknown) => {
      const event: Record<string, unknown> = {};
      events.push(event);
      return handler(request, context, event);
    };
  },
}));

const { POST } = await import("@/app/api/newsletter/subscribe/route");

const post = (body: unknown) =>
  POST(
    new Request("https://app.example/api/newsletter/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  lists.on = new Set(["product_updates", "on_device"]);
  requested.length = 0;
  events.length = 0;
});

describe("POST /api/newsletter/subscribe lists", () => {
  it("starts the double opt-in on the list asked for, and logs the list but not the address", async () => {
    const res = await post({ email: "a@b.co", list: "on_device" });
    expect(res.status).toBe(200);
    expect(requested).toEqual([{ email: "a@b.co", list: "on_device" }]);
    expect(events.at(-1)).toMatchObject({ newsletter_list: "on_device", outcome: "success" });
    expect(JSON.stringify(events.at(-1))).not.toContain("a@b.co");
  });

  it("treats a missing or unknown list as product updates", async () => {
    await post({ email: "a@b.co" });
    await post({ email: "a@b.co", list: "everyone" });
    expect(requested.map((r) => r.list)).toEqual(["product_updates", "product_updates"]);
  });

  it("answers 404 for a list that is not set up", async () => {
    lists.on.delete("on_device");
    const res = await post({ email: "a@b.co", list: "on_device" });
    expect(res.status).toBe(404);
    expect(requested).toHaveLength(0);
  });
});

describe("POST /api/newsletter/subscribe rate-limit key", () => {
  it("stores a keyed hash of the IP, never the address", async () => {
    limiterKeys.length = 0;
    await post({ email: "a@b.co" });
    expect(limiterKeys).toEqual([expect.stringMatching(/^newsletter:ip:[0-9a-f]{64}$/)]);
  });
});
