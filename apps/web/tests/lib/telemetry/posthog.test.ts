import { flushEventSinks, logger, shutdownEventSinks } from "@receipt-ocr/core/telemetry";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  noteCaller,
  setPersonSender,
  setProductEventSender,
  track,
} from "@/lib/telemetry/analytics";
import { parsePostHog } from "@/lib/telemetry/posthog-config";
import { notePostHogFailure, startPostHog } from "@/lib/telemetry/posthog";

vi.mock("server-only", () => ({}));

const onError: ((error: unknown) => void)[] = [];
const client = {
  capture: vi.fn(),
  identify: vi.fn(),
  flush: vi.fn(async () => {}),
  shutdown: vi.fn(async () => {}),
  on: vi.fn((event: string, cb: (error: unknown) => void) => {
    if (event === "error") onError.push(cb);
    return () => {};
  }),
};

beforeAll(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  startPostHog({ key: "phc_test", host: "https://us.i.posthog.com" }, {}, client as never);
});

afterAll(async () => {
  setProductEventSender(undefined);
  setPersonSender(undefined);
  await shutdownEventSinks();
  vi.restoreAllMocks();
});

describe("PostHog on the server", () => {
  it("turns finished units of work into named events, after the logger's allowlist", async () => {
    logger.emit({
      event: "receipt.upload",
      unit: "request",
      status_code: 200,
      user_id: "u_1",
      organization_id: "org_1",
      mode: "instant",
      plan: "free",
      merchant: "Dr Smith Clinic",
    } as never);
    await flushEventSinks();
    expect(client.capture).toHaveBeenCalledWith({
      distinctId: "u_1",
      event: "receipt_uploaded",
      properties: { mode: "instant", plan: "free", workspace_id: "org_1", $geoip_disable: true },
      groups: { workspace: "org_1" },
    });
    expect(client.flush).toHaveBeenCalled();
    expect(JSON.stringify(client.capture.mock.calls)).not.toContain("Dr Smith");
  });

  it("captures nothing an admin did while impersonating: an export or a scan", async () => {
    client.capture.mockClear();
    const who = { user_id: "u_1", organization_id: "org_1", impersonated_by: "admin_1" };
    logger.emit({
      ...who,
      event: "receipt.export",
      unit: "request",
      status_code: 200,
      count: 3,
    });
    logger.emit({
      ...who,
      event: "job.attempt",
      unit: "job_attempt",
      trigger: "upload",
      queue: { outcome: "succeeded" },
      ocr: { model: "fixture", calls: 1 },
    });
    logger.emit({
      ...who,
      event: "job.attempt",
      unit: "job_attempt",
      queue: { outcome: "dead", error_kind: "timeout" },
    });
    await flushEventSinks();
    expect(client.capture).not.toHaveBeenCalled();
  });

  it("sends track() events through the same check", () => {
    client.capture.mockClear();
    track({
      name: "signed_up",
      userId: "u_2",
      props: { method: "email", email: "jane@example.com" },
    });
    expect(client.capture).toHaveBeenCalledWith({
      distinctId: "u_2",
      event: "signed_up",
      properties: { method: "email", $geoip_disable: true },
    });
  });
});

describe("linking a sign-up to its visits", () => {
  const visitor = "0199a0b2-3c4d-7e5f-8a6b-7c8d9e0f1a2b";
  beforeEach(() => {
    client.capture.mockClear();
    client.identify.mockClear();
  });

  it("links the visitor id first, then sends the event with the browser's id", () => {
    track({
      name: "signed_up",
      userId: "u_3",
      visitorId: visitor,
      props: { $device_id: visitor },
    });
    expect(client.identify).toHaveBeenCalledWith({
      distinctId: "u_3",
      properties: { $anon_distinct_id: visitor },
      disableGeoip: true,
    });
    expect(client.capture).toHaveBeenCalledWith({
      distinctId: "u_3",
      event: "signed_up",
      properties: { $device_id: visitor, $geoip_disable: true },
    });
    expect(client.identify.mock.invocationCallOrder[0]).toBeLessThan(
      client.capture.mock.invocationCallOrder[0]!,
    );
  });

  it("links nothing without a visitor id, or with one PostHog didn't make", () => {
    track({ name: "signed_up", userId: "u_4", props: { method: "email" } });
    track({
      name: "signed_up",
      userId: "u_4",
      visitorId: "jane@example.com",
      props: { $device_id: "device 1" },
    });
    expect(client.identify).not.toHaveBeenCalled();
    expect(client.capture.mock.lastCall![0].properties).toEqual({ $geoip_disable: true });
  });
});

describe("PostHog send failures", () => {
  it("log one local notice a minute, never to the sinks", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const emit = vi.spyOn(logger, "emit");
    client.flush.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(flushEventSinks()).resolves.toBeUndefined();
    for (const cb of onError) cb(new TypeError("fetch failed"));
    for (const cb of onError) cb(new TypeError("fetch failed"));
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(
      {
        event: "telemetry.export_failed",
        unit: "log",
        kind: "posthog",
        error: { class: "TypeError" },
      },
      { level: "error", localOnly: true },
    );
    expect(error).toHaveBeenCalledTimes(1);
    notePostHogFailure(new Error("later"), Date.now() + 61_000);
    expect(emit).toHaveBeenCalledTimes(2);
    emit.mockRestore();
  });
});

describe("person properties", () => {
  const from = (country?: string, region?: string, city?: string) =>
    new Headers({
      ...(country ? { "x-vercel-ip-country": country } : {}),
      ...(region ? { "x-vercel-ip-country-region": region } : {}),
      ...(city ? { "x-vercel-ip-city": city } : {}),
    });
  const set = () => client.capture.mock.calls.map(([call]) => call.properties.$set);
  beforeEach(() => {
    client.capture.mockClear();
    vi.stubEnv("VERCEL", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sets a signed-in user's location once per change", () => {
    noteCaller({ userId: "u_loc" }, from("NP", "BA", "Kathmandu"));
    noteCaller({ userId: "u_loc" }, from("NP", "BA", "Kathmandu"));
    expect(client.capture).toHaveBeenCalledTimes(1);
    expect(client.capture).toHaveBeenCalledWith({
      distinctId: "u_loc",
      event: "$set",
      properties: {
        $set: {
          $geoip_country_code: "NP",
          $geoip_subdivision_1_code: "BA",
          $geoip_city_name: "Kathmandu",
        },
        $geoip_disable: true,
      },
    });
    noteCaller({ userId: "u_loc" }, from("IN"));
    expect(set()[1]).toEqual({ $geoip_country_code: "IN" });
  });

  it("marks a platform admin as an internal user, with or without a location", () => {
    noteCaller({ userId: "u_admin", platformAdmin: true }, from("NP"));
    noteCaller({ userId: "u_admin2", platformAdmin: true }, from());
    expect(set()).toEqual([
      { $geoip_country_code: "NP", $internal_or_test_user: true },
      { $internal_or_test_user: true },
    ]);
  });

  it("sends nothing without a location or for something that isn't an id", () => {
    noteCaller({ userId: "u_loc2" }, from());
    noteCaller({ userId: "not an id!" }, from("NP"));
    expect(client.capture).not.toHaveBeenCalled();
  });
});

describe("parsePostHog", () => {
  it("needs a project key and an https host", () => {
    expect(parsePostHog({})).toBeNull();
    expect(parsePostHog({ POSTHOG_KEY: "phx_personalkeythatcanreadeverything" })).toBeNull();
    expect(parsePostHog({ POSTHOG_KEY: "phc_0123456789abcdefABCD" })).toEqual({
      key: "phc_0123456789abcdefABCD",
      host: "https://us.i.posthog.com",
    });
    expect(
      parsePostHog({
        POSTHOG_KEY: "phc_0123456789abcdefABCD",
        POSTHOG_HOST: "https://eu.i.posthog.com/",
      }),
    ).toEqual({ key: "phc_0123456789abcdefABCD", host: "https://eu.i.posthog.com" });
    expect(
      parsePostHog({
        POSTHOG_KEY: "phc_0123456789abcdefABCD",
        POSTHOG_HOST: "http://eu.i.posthog.com",
      }),
    ).toBeNull();
  });
});
