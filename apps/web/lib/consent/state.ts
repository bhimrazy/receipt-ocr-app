import { CONSENT_MAX_AGE_SECONDS, CONSENT_VERSION } from "./config";

/** The visitor's saved choice. `marketing` is always false until a marketing tool exists. */
export type ConsentRecord = {
  version: number;
  /** Seconds since the epoch. */
  savedAt: number;
  /** Analytics cookies (PostHog's returning-visitor ID, Google Analytics): opt-in. Null: ask. */
  analytics: boolean | null;
  marketing: boolean;
  /** Visits counted without cookies (PostHog, Vercel Web Analytics): on unless the visitor objects. */
  visitCounts: boolean;
};

export type ConsentChoice = { analytics: boolean; marketing: boolean; visitCounts: boolean };

/** Which optional tools this build runs. `visitCounts` is true with PostHog or Vercel's counts. */
export type ConsentFeatures = {
  googleAnalytics: boolean;
  postHog: boolean;
  visitCounts: boolean;
};

export type PrivacySignals = {
  /** Global Privacy Control: a do-not-sell-or-share request (CCPA/CPRA and other US states). */
  gpc: boolean;
  /** Do Not Track: no legal force, but a plain request not to be measured. */
  dnt: boolean;
};

export function serializeConsent(record: ConsentRecord): string {
  return new URLSearchParams({
    v: String(record.version),
    ts: String(record.savedAt),
    analytics: record.analytics ? "1" : "0",
    marketing: record.marketing ? "1" : "0",
    pagecounts: record.visitCounts ? "1" : "0",
  }).toString();
}

const flag = (value: string | null) => (value === "1" ? true : value === "0" ? false : null);

/**
 * Null when there is no usable choice: missing, malformed, saved under an unknown version, dated in
 * the future, or older than the 6-month lifetime. Null means "ask again".
 *
 * A record of an earlier version keeps its objection to visit counts, but not its analytics
 * answer. In version 1, "Accept all" saved analytics=1 even where no analytics cookies were offered.
 */
export function parseConsent(raw: string | undefined, nowSeconds: number): ConsentRecord | null {
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const version = Number(params.get("v"));
  const savedAt = Number(params.get("ts"));
  const analytics = flag(params.get("analytics"));
  const marketing = flag(params.get("marketing"));
  const visitCounts = flag(params.get("pagecounts"));
  if (!Number.isInteger(version) || version < 1 || version > CONSENT_VERSION) return null;
  if (!Number.isInteger(savedAt) || savedAt <= 0) return null;
  // A day of slack for clock skew between the server that set it and this device.
  if (savedAt > nowSeconds + 86_400 || nowSeconds - savedAt > CONSENT_MAX_AGE_SECONDS) return null;
  if (analytics === null || marketing === null || visitCounts === null) return null;
  return {
    version,
    savedAt,
    analytics: version === CONSENT_VERSION ? analytics : null,
    marketing,
    visitCounts,
  };
}

/** Until the choice expires and the card asks again. */
export function consentDaysLeft(record: ConsentRecord, nowSeconds: number): number {
  return (record.savedAt + CONSENT_MAX_AGE_SECONDS - nowSeconds) / 86_400;
}

export function makeRecord(choice: ConsentChoice, nowSeconds: number): ConsentRecord {
  return { version: CONSENT_VERSION, savedAt: Math.floor(nowSeconds), ...choice };
}

export const ACCEPT_ALL: ConsentChoice = { analytics: true, marketing: false, visitCounts: true };
export const REJECT_ALL: ConsentChoice = { analytics: false, marketing: false, visitCounts: false };
const COUNTS_ONLY: ConsentChoice = { analytics: false, marketing: false, visitCounts: true };

/** Decline in the card refuses what the card asked for. With GA, visit counts wait for it too. */
export function declineChoice(features: ConsentFeatures): ConsentChoice {
  return features.googleAnalytics ? REJECT_ALL : COUNTS_ONLY;
}

export function readSignals(nav: {
  globalPrivacyControl?: unknown;
  doNotTrack?: unknown;
}): PrivacySignals {
  return { gpc: nav.globalPrivacyControl === true, dnt: nav.doNotTrack === "1" };
}

/**
 * What may run right now. Global Privacy Control and Do Not Track turn off all of it, and neither
 * can be overridden from the dialog.
 */
export function allowedTools(
  record: ConsentRecord | null,
  signals: PrivacySignals,
  features: ConsentFeatures,
): { analytics: boolean; visitCounts: boolean } {
  const objects = signals.gpc || signals.dnt;
  return {
    analytics:
      (features.googleAnalytics || features.postHog) && !objects && record?.analytics === true,
    visitCounts:
      features.visitCounts && !objects && (record ? record.visitCounts : !features.googleAnalytics),
  };
}

/**
 * The card asks only when a tool that needs consent is configured, the visitor hasn't answered,
 * and the browser hasn't already answered for them. Someone who turned visit counts off isn't
 * asked for more.
 */
export function needsAnswer(
  record: ConsentRecord | null,
  signals: PrivacySignals,
  features: ConsentFeatures,
): boolean {
  if (!(features.googleAnalytics || features.postHog) || signals.gpc || signals.dnt) return false;
  return record === null || (record.analytics === null && record.visitCounts);
}
