import type { CaptureResult } from "posthog-js";
import { isAnalyticsPath } from "./config";

const PAGE_EVENTS = new Set(["$pageview", "$pageleave"]);
const USE_EVENTS = new Set(["$autocapture", "$rageclick", "$web_vitals"]);

/** A receipt is on screen here, and the page promises it stays on the device: page views only. */
const PAGE_EVENTS_ONLY = new Set(["/receipt-to-csv"]);

/**
 * Every browser event passes through here before PostHog sees it. A closed set of events, only
 * while a public page is open, with every address cut to its path. The library stays on the page
 * after a client navigation into /app, so an event can fire there, or on the way back out, holding
 * an app address or title. Null drops the event.
 */
export function filterVisitorEvent(
  event: CaptureResult | null,
  here: { origin: string; pathname: string },
): CaptureResult | null {
  if (!event || !isAnalyticsPath(here.pathname)) return null;
  const url = cleanUrl(event.properties.$current_url, here.origin);
  if (!url || !isSameSite(url, here.origin)) return null;

  const pageOnly =
    PAGE_EVENTS_ONLY.has(here.pathname) || PAGE_EVENTS_ONLY.has(pathOf(url, here.origin));
  if (!PAGE_EVENTS.has(event.event) && (pageOnly || !USE_EVENTS.has(event.event))) return null;

  const properties: CaptureResult["properties"] = {};
  for (const [key, value] of Object.entries(event.properties)) {
    if (!keepProperty(key)) continue;
    const clean = cleanValue(key, value, here.origin);
    if (clean !== undefined) properties[key] = clean;
  }
  // Person properties ($set, $set_once) are left behind: visitors have no profile.
  return { uuid: event.uuid, event: event.event, properties, timestamp: event.timestamp };
}

const SESSION_ENTRY = "$session_entry_";

/**
 * PostHog's own properties start with "$". The rest are dropped but for the campaign tags: the
 * page title (it can still be the receipt page's just after leaving the app), ad click ids and
 * search terms.
 */
function keepProperty(key: string): boolean {
  if (key.startsWith(SESSION_ENTRY)) {
    return /^(url|host|pathname|referrer|referring_domain|utm_\w+)$/.test(
      key.slice(SESSION_ENTRY.length),
    );
  }
  // $elements repeats $elements_chain, which is what gets cleaned.
  if (/^\$(set|set_once|unset|elements|title)$|^\$initial_/.test(key)) return false;
  return key.startsWith("$") || /^(token|distinct_id|utm_\w+)$/.test(key);
}

function cleanValue(key: string, value: unknown, origin: string): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    if (key === "$elements_chain") return cleanElementsChain(value, origin);
    if (key.endsWith("pathname")) return isAnalyticsPath(value) ? value : undefined;
    return HAS_SCHEME.test(value) ? cleanUrl(value, origin) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cleanValue(key, item, origin)).filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .map(([name, item]) => [name, cleanValue(name, item, origin)] as const)
        .filter(([, item]) => item !== undefined),
    );
  }
  return value;
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0]!;

const pathOf = (url: string, origin: string) => url.slice(origin.length) || "/";

const isSameSite = (url: string, origin: string) => url === origin || url.startsWith(`${origin}/`);

/** Without query and fragment; undefined for a page of this site outside the public list. */
function cleanUrl(value: unknown, origin: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = withoutQuery(value);
  if (isSameSite(url, origin) && !isAnalyticsPath(pathOf(url, origin))) return undefined;
  return url;
}

/**
 * The clicked element and its parents, as `a.class:attr__href="/x"text="…"`; quotes inside a value
 * are escaped. Addresses keep their path, and a link into the app only its first part ("/app").
 */
function cleanElementsChain(chain: string, origin: string): string {
  return chain.replace(
    /(href|attr__[\w-]+)="((?:\\"|[^"])*)"/g,
    (match, name: string, value: string) => {
      const isAddress = name.endsWith("href") || value.startsWith("/") || HAS_SCHEME.test(value);
      if (!isAddress) return match;
      const url = withoutQuery(value);
      const path = isSameSite(url, origin) ? pathOf(url, origin) : url;
      const isPublic = !path.startsWith("/") || path.startsWith("//") || isAnalyticsPath(path);
      return `${name}="${isPublic ? url : `/${path.split("/")[1]}`}"`;
    },
  );
}
