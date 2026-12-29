import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveScope } from "@/lib/session";
import {
  setPersonSender,
  setProductEventSender,
  type ProductEvent,
} from "@/lib/telemetry/analytics";

let scope: ActiveScope | null = null;
let sentHeaders = new Headers();
const counts = new Map<string, number>();
let limiterDown = false;

vi.mock("@/lib/session", () => ({ getActiveScope: async () => scope }));
vi.mock("next/headers", () => ({ headers: async () => sentHeaders }));
vi.mock("@receipt-ocr/core", () => ({
  hitRateLimit: (key: string, _windowMs: number, max: number) => ({ key, max }),
}));
vi.mock("@/lib/runtime", () => ({
  runtime: {
    runPromise: async ({ key, max }: { key: string; max: number }) => {
      if (limiterDown) throw new Error("db down");
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { allowed: counts.get(key)! <= max };
    },
  },
}));

const { recordAppOpened, recordReceiptExported } = await import("@/lib/app-use-actions");

const sent: (ProductEvent | { person: unknown })[] = [];
beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.useFakeTimers({ now: new Date("2026-12-29T10:00:00Z"), toFake: ["Date"] });
  sent.length = 0;
  counts.clear();
  limiterDown = false;
  sentHeaders = new Headers();
  scope = { organizationId: "org_1", userId: "u_1", role: "owner" };
  setProductEventSender((event) => sent.push(event));
  setPersonSender((_userId, person) => sent.push({ person }));
});
afterEach(() => {
  setProductEventSender(undefined);
  setPersonSender(undefined);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const exported = {
  name: "csv_exported",
  userId: "u_1",
  workspaceId: "org_1",
  props: { count: 1, source: "receipt", workspace_id: "org_1" },
};
const opened = (standalone: boolean) => ({
  name: "app_opened",
  userId: "u_1",
  workspaceId: "org_1",
  props: { standalone, workspace_id: "org_1" },
});

describe("recordReceiptExported", () => {
  it("counts one receipt, up to 30 a minute", async () => {
    await recordReceiptExported();
    expect(sent).toEqual([exported]);
    for (let i = 0; i < 40; i++) await recordReceiptExported();
    expect(sent).toHaveLength(30);
  });
});

describe("recordAppOpened", () => {
  it("counts a user once per UTC day, by how the app was first opened", async () => {
    await recordAppOpened(true);
    await recordAppOpened(false);
    expect(sent).toEqual([opened(true)]);
    vi.setSystemTime(new Date("2026-12-30T00:00:01Z"));
    await recordAppOpened(false);
    expect(sent).toEqual([opened(true), opened(false)]);
  });

  it("sends the location and the internal mark before the event", async () => {
    sentHeaders = new Headers({ "x-vercel-ip-country": "NP" });
    scope = { ...scope!, platformAdmin: true };
    await recordAppOpened(false);
    expect(sent).toEqual([
      { person: { $geoip_country_code: "NP", $internal_or_test_user: true } },
      opened(false),
    ]);
  });

  it.each(["sec-gpc", "dnt"])("sends nothing for a browser that sends %s", async (signal) => {
    sentHeaders = new Headers({ [signal]: "1" });
    await recordAppOpened(false);
    expect(sent).toEqual([]);
    expect(counts.size).toBe(0);
  });

  it("ignores anything but a boolean", async () => {
    await recordAppOpened("jane@example.com" as never);
    expect(sent).toEqual([]);
  });
});

describe.each([
  ["recordReceiptExported", () => recordReceiptExported()],
  ["recordAppOpened", () => recordAppOpened(false)],
])("%s", (_name, action) => {
  it("sends nothing signed out, impersonated or when the limiter fails, and never throws", async () => {
    limiterDown = true;
    await expect(action()).resolves.toBeUndefined();
    limiterDown = false;
    scope = { ...scope!, impersonatedBy: "admin_1" };
    await action();
    scope = null;
    await action();
    expect(sent).toEqual([]);
    expect(counts.size).toBe(0);
  });

  it("does no work without PostHog", async () => {
    setProductEventSender(undefined);
    await action();
    expect(counts.size).toBe(0);
  });
});
