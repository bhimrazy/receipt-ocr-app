import { flushEventSinks, logger, shutdownEventSinks } from "@receipt-ocr/core/telemetry";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setPersonSender, setProductEventSender } from "@/lib/telemetry/analytics";
import { startPostHog } from "@/lib/telemetry/posthog";

vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: vi.fn() } }));
vi.mock("@/lib/env", () => ({ authEnv: { trustedOrigins: [], ipAddress: {} } }));

const { annotateCaller, withRequestEvent } = await import("@/lib/http");

type Capture = { event: string; timestamp?: Date; properties: Record<string, unknown> };
const client = {
  capture: vi.fn<(call: Capture) => void>(),
  flush: vi.fn(async () => {}),
  shutdown: vi.fn(async () => {}),
  on: vi.fn(),
};

const START = new Date("2026-12-29T10:00:00.000Z");
const scope = { userId: "u_1", organizationId: "org_1" };

beforeAll(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  startPostHog({ key: "phc_test", host: "https://us.i.posthog.com" }, {}, client as never);
});
beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
});
afterEach(() => {
  client.capture.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  setProductEventSender(undefined);
  setPersonSender(undefined);
  await shutdownEventSinks();
  vi.restoreAllMocks();
});

/** An instant upload: its scan's own event is written while the request is still open. */
const instantUpload = withRequestEvent(
  { event: "receipt.upload", route: "/api/receipts" },
  (_request, _context, event) => {
    annotateCaller(event, { scope });
    event.mode = "instant";
    vi.setSystemTime(START.getTime() + 5_000);
    logger.emit({
      event: "job.attempt",
      unit: "job_attempt",
      user_id: scope.userId,
      organization_id: scope.organizationId,
      trigger: "upload",
      queue: { outcome: "succeeded" },
      ocr: { model: "fixture", calls: 1, fallback: false },
      timings_ms: { "ai.extract": 4_000 },
    });
    vi.setSystemTime(START.getTime() + 5_010);
    return Response.json({ status: "completed" });
  },
);
const edit = withRequestEvent(
  { event: "receipt.update", route: "/api/receipts/[id]" },
  (_request, _context, event) => {
    annotateCaller(event, { scope });
    event.flags = { total: true };
    return Response.json({ ok: true });
  },
);
const request = () =>
  new Request("https://app.example/api/x", {
    method: "POST",
    headers: { "x-vercel-ip-country": "NP", "x-vercel-ip-city": "Pokhara" },
  });

describe("a request's product events", () => {
  it("send the location first, and date the upload before its scan", async () => {
    await instantUpload(request());
    await flushEventSinks();
    const sent = client.capture.mock.calls.map(([call]) => call);
    expect(sent[0]).toMatchObject({
      event: "$set",
      properties: { $set: { $geoip_country_code: "NP", $geoip_city_name: "Pokhara" } },
    });
    const uploaded = sent.find((call) => call.event === "receipt_uploaded")!;
    expect(uploaded.timestamp).toEqual(START);
    // No timestamp of its own: the SDK stamps it when captured, 5 s after the upload began.
    const scanned = sent.find((call) => call.event === "receipt_scanned")!;
    expect(scanned.timestamp).toBeUndefined();
    expect(scanned.properties).toMatchObject({ reading_ms: 4_000 });
    expect(sent).toHaveLength(3);
    const lines = vi.mocked(console.info).mock.calls.flat().join("\n");
    expect(lines).not.toContain("Pokhara");
  });

  it("change nothing for an upload or an edit when PostHog's client throws", async () => {
    client.capture.mockImplementation(() => {
      throw new Error("queue full");
    });
    const uploaded = await instantUpload(request());
    expect(await uploaded.json()).toEqual({ status: "completed" });
    const edited = await edit(request());
    expect(edited.status).toBe(200);
    expect(await edited.json()).toEqual({ ok: true });
    expect(client.capture).toHaveBeenCalled();
  });
});
