import { describe, expect, it, vi } from "vitest";
import { CONSENT_COOKIE, CONSENT_VERSION } from "@/lib/consent/config";
import { serializeConsent } from "@/lib/consent/state";

vi.mock("@/lib/env", () => ({
  authEnv: {
    betterAuthUrl: "https://app.example",
    trustedOrigins: ["https://app.example"],
    ipAddress: {},
  },
}));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logger: { emit: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { POST } = await import("@/app/api/consent/route");

const choice = serializeConsent({
  version: CONSENT_VERSION,
  savedAt: Math.floor(Date.now() / 1000),
  analytics: true,
  marketing: false,
  visitCounts: true,
});
const post = (body: string, origin?: string) =>
  POST(
    new Request("https://app.example/api/consent", {
      method: "POST",
      headers: origin ? { origin } : {},
      body,
    }),
  );

describe("POST /api/consent", () => {
  it.each([
    ["no Origin", undefined],
    ["a foreign Origin", "https://evil.example"],
    ["an opaque Origin", "null"],
  ])("refuses %s with 403 and sets no cookie", async (_name, origin) => {
    const res = await post(choice, origin);
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses an oversized body", async () => {
    const res = await post("x".repeat(257), "https://app.example");
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("re-sets a valid choice from the app's own origin", async () => {
    const res = await post(choice, "https://app.example");
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain(`${CONSENT_COOKIE}=`);
  });
});
