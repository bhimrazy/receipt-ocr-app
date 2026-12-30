import { APIError } from "better-auth/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCEPT_ALL, makeRecord, REJECT_ALL, serializeConsent } from "@/lib/consent/state";

const env = vi.hoisted(() => ({
  visitorPostHog: { key: "phc_test", host: "https://us.i.posthog.com" } as { key: string } | null,
  consentFeatures: { googleAnalytics: false, postHog: true, visitCounts: true },
}));
vi.mock("@/lib/consent/env", () => env);
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: vi.fn(async () => ({ count: 1 })) } }));

const { countSignUp } = await import("@/lib/account-counts");
const { setProductEventSender } = await import("@/lib/telemetry/analytics");
const { markVisitsLinked, signUpVisitor, visitorOf } = await import("@/lib/telemetry/visit-link");

const visitorId = "0199a0b2-3c4d-7e5f-8a6b-7c8d9e0f1a2b";
const deviceId = "0199a0b2-3c4d-7e5f-8a6b-000000000000";
const stored = { distinct_id: visitorId, $device_id: deviceId, $sesid: [1, "s", 1] };
const posthog = (value: unknown) =>
  `ph_phc_test_posthog=${encodeURIComponent(typeof value === "string" ? value : JSON.stringify(value))}`;
const consent = (choice: typeof ACCEPT_ALL) =>
  `consent=${encodeURIComponent(serializeConsent(makeRecord(choice, Date.now() / 1000)))}`;
const headers = (cookies: string[], extra: Record<string, string> = {}) =>
  new Headers({ cookie: cookies.join("; "), ...extra });

beforeEach(() => {
  env.consentFeatures.googleAnalytics = false;
  setProductEventSender(vi.fn());
});
afterEach(() => setProductEventSender(undefined));

describe("visitorOf", () => {
  it("reads both ids once analytics is accepted, or before any answer", () => {
    const visitor = { deviceId, visitorId };
    expect(visitorOf(headers([posthog(stored), consent(ACCEPT_ALL)]))).toEqual(visitor);
    expect(visitorOf(headers([posthog(stored)]))).toEqual(visitor);
  });

  it("reads nothing from someone who declined or sends a privacy signal, whatever cookie is left", () => {
    expect(visitorOf(headers([posthog(stored), consent(REJECT_ALL)]))).toBeNull();
    for (const signal of ["sec-gpc", "dnt"]) {
      const sent = headers([posthog(stored), consent(ACCEPT_ALL)], { [signal]: "1" });
      expect(visitorOf(sent), signal).toBeNull();
    }
  });

  it("waits for an Accept when Google Analytics makes analytics opt-in", () => {
    env.consentFeatures.googleAnalytics = true;
    expect(visitorOf(headers([posthog(stored)]))).toBeNull();
    expect(visitorOf(headers([posthog(stored), consent(ACCEPT_ALL)]))).not.toBeNull();
  });

  it("ignores a missing, malformed or other project's cookie", () => {
    for (const value of [
      "not json",
      "null",
      "[]",
      { distinct_id: visitorId },
      { distinct_id: "jane@example.com", $device_id: deviceId },
      { distinct_id: visitorId, $device_id: { id: deviceId } },
    ]) {
      expect(visitorOf(headers([posthog(value)])), JSON.stringify(value)).toBeNull();
    }
    expect(visitorOf(undefined)).toBeNull();
    expect(visitorOf(headers(["other=1"]))).toBeNull();
    expect(visitorOf(headers([posthog(stored).replace("phc_test", "phc_other")]))).toBeNull();
  });

  it("gives only the browser's id while its visits belong to an earlier account", () => {
    expect(visitorOf(headers([posthog(stored), "visits_linked=1"]))).toEqual({ deviceId });
  });
});

describe("at a sign-up", () => {
  const context = (path: string, cookies: string[], returned: unknown = {}) => {
    const setCookie = vi.fn();
    const ctx = {
      path,
      params: path === "/callback/:id" ? { id: "google" } : undefined,
      headers: headers(cookies),
      context: { returned, newSession: null },
      setCookie,
    } as unknown as Parameters<typeof markVisitsLinked>[0];
    return { ctx, setCookie };
  };

  it("marks an email sign-up, for a new address or not, and a Google one", async () => {
    const email = context("/sign-up/email", [posthog(stored)]);
    markVisitsLinked(email.ctx);
    expect(email.setCookie).toHaveBeenCalledWith("visits_linked", "1", expect.anything());

    const google = context("/callback/:id", [posthog(stored)], new APIError("FOUND"));
    await countSignUp("u_1", google.ctx);
    markVisitsLinked(google.ctx);
    expect(google.setCookie).toHaveBeenCalledOnce();
  });

  it("gives an account an admin creates none of the admin's visits, and leaves their browser alone", async () => {
    const { ctx, setCookie } = context("/admin/create-user", [posthog(stored)]);
    await countSignUp("u_2", ctx);
    expect(signUpVisitor(ctx)).toBeNull();
    markVisitsLinked(ctx);
    expect(setCookie).not.toHaveBeenCalled();
    expect(signUpVisitor(context("/sign-up/email", [posthog(stored)]).ctx)).toEqual({
      deviceId,
      visitorId,
    });
  });

  it("sets nothing while server events are off", () => {
    setProductEventSender(undefined);
    const { ctx, setCookie } = context("/sign-up/email", [posthog(stored)]);
    markVisitsLinked(ctx);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("sets nothing for a sign-in, a failed sign-up or a visitor who declined", () => {
    for (const { ctx, setCookie } of [
      context("/callback/:id", [posthog(stored)], new APIError("FOUND")),
      context("/sign-in/email", [posthog(stored)]),
      context("/sign-up/email", [posthog(stored)], new APIError("BAD_REQUEST")),
      context("/sign-up/email", [posthog(stored), consent(REJECT_ALL)]),
    ]) {
      markVisitsLinked(ctx);
      expect(setCookie, ctx.path).not.toHaveBeenCalled();
    }
  });
});
