/**
 * Pages where analytics may run. Everything else is left out on purpose: /app and /admin titles
 * and URLs carry receipt and workspace ids, and the reset-password and invitation pages carry
 * tokens. Exact paths, plus the pages one level under each prefix (content pages, whose slugs are
 * fixed copy and carry no ids).
 */
export const ANALYTICS_PATH_LIST = [
  "/",
  "/pricing",
  "/refunds",
  "/privacy",
  "/terms",
  "/cookies",
  "/sign-in",
  "/sign-up",
  "/use-cases",
  "/guides",
  "/receipt-to-csv",
] as const;
export const ANALYTICS_PREFIX_LIST = ["/use-cases/", "/guides/"] as const;
const ANALYTICS_PATHS = new Set<string>(ANALYTICS_PATH_LIST);

export function isAnalyticsPath(pathname: string): boolean {
  if (ANALYTICS_PATHS.has(pathname)) return true;
  return ANALYTICS_PREFIX_LIST.some(
    (prefix) => pathname.startsWith(prefix) && /^[a-z0-9-]+$/.test(pathname.slice(prefix.length)),
  );
}

/**
 * The version of the cookie notice an answer was given to. Version 2 added PostHog's visitor
 * cookie. Version 3 shows the notice once more, now that visits can be linked to an account. They
 * are linked before an answer too, like the rest of analytics. Bump it before analytics cookies
 * cover anything more, turning Google Analytics on included: older records then keep their
 * objection to visit counts, but the card asks about analytics cookies again (parseConsent).
 */
export const CONSENT_VERSION = 3;
export const CONSENT_COOKIE = "consent";
export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 183;

/** Set by the server when a sign-up took this browser's visits, until the page has a new visitor id. */
export const LINKED_VISITS_COOKIE = "visits_linked";

/**
 * GA4 measurement ids look like `G-XXXXXXXXXX`. Anything else (a pasted API secret, a UA- id) is
 * refused and GA stays off.
 */
export function parseGaMeasurementId(raw: string | undefined): string | undefined {
  const id = raw?.trim();
  return id && /^G-[A-Z0-9]{4,16}$/.test(id) ? id : undefined;
}

/** Turns a URL into origin + path: query strings and fragments can carry tokens and ids. */
export function stripUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "";
  }
}
