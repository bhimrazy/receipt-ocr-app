import { describe, expect, it } from "vitest";
import {
  CONSENT_MAX_AGE_SECONDS,
  CONSENT_VERSION,
  isAnalyticsPath,
  parseGaMeasurementId,
  stripUrl,
} from "@/lib/consent/config";
import {
  ACCEPT_ALL,
  REJECT_ALL,
  allowedTools,
  consentDaysLeft,
  makeRecord,
  needsAnswer,
  parseConsent,
  readSignals,
  serializeConsent,
} from "@/lib/consent/state";

const now = 1_800_000_000;
/** Production: PostHog and Vercel's counts. */
const live = { googleAnalytics: false, postHog: true, visitCounts: true };
const withGa = { googleAnalytics: true, postHog: false, visitCounts: true };
const countsOnly = { googleAnalytics: false, postHog: false, visitCounts: true };
const off = { analytics: false, visitCounts: false };
const none = { gpc: false, dnt: false };

describe("consent record", () => {
  it("round-trips through the cookie value", () => {
    const record = makeRecord({ analytics: true, marketing: false, visitCounts: false }, now);
    expect(parseConsent(serializeConsent(record), now)).toEqual(record);
  });

  it("treats an unknown version as no choice", () => {
    for (const version of [CONSENT_VERSION + 1, 0]) {
      const value = serializeConsent({ ...makeRecord(ACCEPT_ALL, now), version });
      expect(parseConsent(value, now)).toBeNull();
    }
  });

  it("asks a version 1 visitor about analytics cookies again, even after Accept all", () => {
    const record = parseConsent("v=1&ts=1800000000&analytics=1&marketing=0&pagecounts=1", now);
    expect(record).toMatchObject({ analytics: null, visitCounts: true });
    expect(allowedTools(record, none, live)).toEqual({ analytics: true, visitCounts: true });
    expect(allowedTools(record, none, withGa)).toEqual({ analytics: false, visitCounts: true });
    expect(needsAnswer(record, none, live)).toBe(true);
  });

  it("keeps the answers of everyone who answered under version 2", () => {
    const accepted = parseConsent("v=2&ts=1800000000&analytics=1&marketing=0&pagecounts=1", now);
    const declined = parseConsent("v=2&ts=1800000000&analytics=0&marketing=0&pagecounts=0", now);
    for (const features of [live, withGa]) {
      expect(allowedTools(accepted, none, features).analytics).toBe(true);
      expect(allowedTools(declined, none, features)).toEqual(off);
      expect(needsAnswer(accepted, none, features)).toBe(false);
      expect(needsAnswer(declined, none, features)).toBe(false);
    }
  });

  it("keeps a version 1 objection to visit counts, and doesn't ask that visitor for more", () => {
    const record = parseConsent("v=1&ts=1800000000&analytics=0&marketing=0&pagecounts=0", now);
    expect(allowedTools(record, none, live)).toEqual(off);
    expect(needsAnswer(record, none, live)).toBe(false);
  });

  it("expires after 6 months and refuses future dates", () => {
    const value = serializeConsent(makeRecord(ACCEPT_ALL, now));
    expect(parseConsent(value, now + CONSENT_MAX_AGE_SECONDS)).not.toBeNull();
    expect(parseConsent(value, now + CONSENT_MAX_AGE_SECONDS + 1)).toBeNull();
    expect(parseConsent(value, now - 2 * 86_400)).toBeNull();
    expect(consentDaysLeft(makeRecord(ACCEPT_ALL, now), now + 182 * 86_400)).toBe(1);
    expect(consentDaysLeft(null, now)).toBe(183);
  });

  it("treats missing or malformed values as no choice", () => {
    for (const raw of [
      undefined,
      "",
      "garbage",
      "v=1&ts=1800000000&analytics=yes&marketing=0&pagecounts=1",
      "v=1&analytics=1&marketing=0&pagecounts=1",
    ]) {
      expect(parseConsent(raw, now)).toBeNull();
    }
  });
});

describe("what may run", () => {
  it("runs from the first visit, cookie included, until a decline", () => {
    expect(allowedTools(null, none, live)).toEqual({ analytics: true, visitCounts: true });
    expect(allowedTools(null, none, countsOnly)).toEqual({ analytics: false, visitCounts: true });
    expect(allowedTools(makeRecord(ACCEPT_ALL, now), none, live)).toEqual({
      analytics: true,
      visitCounts: true,
    });
    expect(allowedTools(makeRecord(REJECT_ALL, now), none, live)).toEqual(off);
  });

  it("with Google Analytics, runs nothing until a choice, and Decline turns everything off", () => {
    expect(allowedTools(null, none, withGa)).toEqual(off);
    expect(allowedTools(makeRecord(REJECT_ALL, now), none, withGa)).toEqual(off);
    expect(allowedTools(makeRecord(ACCEPT_ALL, now), none, withGa)).toEqual({
      analytics: true,
      visitCounts: true,
    });
  });

  it("never runs a tool the build doesn't configure", () => {
    const nothing = { googleAnalytics: false, postHog: false, visitCounts: false };
    expect(allowedTools(makeRecord(ACCEPT_ALL, now), none, nothing)).toEqual(off);
  });

  it.each([
    ["Global Privacy Control", { globalPrivacyControl: true }],
    ["Do Not Track", { doNotTrack: "1" }],
  ])("%s turns everything off, even after an accept, and nobody is asked", (_name, nav) => {
    const signals = readSignals(nav);
    expect(allowedTools(makeRecord(ACCEPT_ALL, now), signals, live)).toEqual(off);
    expect(allowedTools(null, signals, live)).toEqual(off);
    expect(needsAnswer(null, signals, live)).toBe(false);
  });

  it("reads only a strict true or 1 as a privacy signal", () => {
    expect(readSignals({ globalPrivacyControl: "true", doNotTrack: "0" })).toEqual(none);
  });

  it("asks only while analytics cookies are configured and unanswered", () => {
    expect(needsAnswer(null, none, live)).toBe(true);
    expect(needsAnswer(null, none, withGa)).toBe(true);
    expect(needsAnswer(null, none, countsOnly)).toBe(false);
    expect(needsAnswer(makeRecord(REJECT_ALL, now), none, live)).toBe(false);
  });
});

describe("config", () => {
  it("allows analytics on public pages only", () => {
    for (const path of [
      "/",
      "/pricing",
      "/refunds",
      "/privacy",
      "/terms",
      "/cookies",
      "/sign-in",
      "/sign-up",
      "/use-cases",
      "/use-cases/expense-reports",
      "/guides",
      "/guides/receipt-ocr",
      "/receipt-to-csv",
    ]) {
      expect(isAnalyticsPath(path)).toBe(true);
    }
    for (const path of [
      "/app",
      "/app/receipts/123",
      "/admin",
      "/reset-password",
      "/accept-invitation/abc",
      "/sign-in/x",
      "/use-cases/a/b",
      "/guides/a/b",
      "/use-cases/",
      "/use-cases/X?y",
    ]) {
      expect(isAnalyticsPath(path)).toBe(false);
    }
  });

  it("accepts only GA4 measurement ids", () => {
    expect(parseGaMeasurementId(" G-ABC123XYZ9 ")).toBe("G-ABC123XYZ9");
    for (const raw of [undefined, "", "UA-1234-1", "g-abc123", "G-ABC123;alert(1)", "phc_secret"]) {
      expect(parseGaMeasurementId(raw)).toBeUndefined();
    }
  });

  it("strips query strings and fragments from URLs", () => {
    expect(stripUrl("https://x.test/sign-in?redirect=/app/receipts/1#a")).toBe(
      "https://x.test/sign-in",
    );
    expect(stripUrl("not a url")).toBe("");
  });
});
