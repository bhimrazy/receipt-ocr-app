import type { CaptureResult } from "posthog-js";
import { isAnalyticsPath } from "./config";

const PAGE_EVENTS = new Set(["$pageview", "$pageleave"]);
const USE_EVENTS = new Set(["$autocapture", "$rageclick", "$web_vitals"]);

/** A receipt is on screen here, and the page promises it stays on the device: page views only. */
const PAGE_EVENTS_ONLY = new Set(["/receipt-to-csv"]);

/**
 * Every browser event passes through here before PostHog sees it. A closed set of events and
 * properties, only while a public page is open, with every address cut to its path. The library stays on the page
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

  const { $prev_pageview_pathname: previous } = event.properties;
  const previousIsPublic = typeof previous === "string" && isAnalyticsPath(previous);
  const properties: CaptureResult["properties"] = {};
  for (const [key, value] of Object.entries(event.properties)) {
    if (!SENT_PROPERTIES.has(key)) continue;
    // Time and scroll depth would describe the receipt page someone just left.
    if (key.startsWith("$prev_pageview_") && !previousIsPublic) continue;
    const clean = cleanValue(key, value, here.origin);
    if (clean !== undefined) properties[key] = clean;
  }
  // Person properties ($set, $set_once) are left behind: visitors have no profile.
  return { uuid: event.uuid, event: event.event, properties, timestamp: event.timestamp };
}

const CAMPAIGN = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const VITALS = ["CLS", "FCP", "INP", "LCP"];

/**
 * Every property that may be sent. PostHog adds more, and an update can add others, so a name that
 * isn't here is dropped: the page title (it can still be the receipt page's just after leaving the
 * app), ad click ids, search terms, $elements (it repeats $elements_chain, which is cleaned) and
 * the library's own diagnostics.
 */
export const SENT_PROPERTIES: ReadonlySet<string> = new Set([
  "token",
  "distinct_id",
  ...["$device_id", "$session_id", "$window_id", "$pageview_id", "$insert_id", "$time"],
  ...["$is_identified", "$process_person_profile", "$lib", "$lib_version"],
  // Page and where the visit came from.
  ...["$current_url", "$host", "$pathname", "$referrer", "$referring_domain", "$search_engine"],
  ...CAMPAIGN,
  ...["url", "host", "pathname", "referrer", "referring_domain", ...CAMPAIGN].map(
    (name) => `$session_entry_${name}`,
  ),
  // Browser and device.
  ...["$browser", "$browser_version", "$browser_language", "$browser_language_prefix"],
  ...["$os", "$os_version", "$device", "$device_type", "$raw_user_agent"],
  ...["$webview_app", "$webview_app_version", "$timezone", "$timezone_offset"],
  ...["$screen_height", "$screen_width", "$viewport_height", "$viewport_width"],
  // The page before, or on a leave the page itself: time and scrolling.
  ...["id", "pathname", "duration"].map((name) => `$prev_pageview_${name}`),
  ...["last", "max"].flatMap((edge) =>
    ["scroll", "scroll_percentage", "content", "content_percentage"].map(
      (name) => `$prev_pageview_${edge}_${name}`,
    ),
  ),
  // Clicks.
  ...["$event_type", "$ce_version", "$el_text", "$elements_chain", "$external_click_url"],
  ...VITALS.flatMap((name) => [`$web_vitals_${name}_value`, `$web_vitals_${name}_event`]),
]);

/** The same, inside a `$web_vitals_*_event`. */
export const SENT_VITAL_PROPERTIES: ReadonlySet<string> = new Set([
  ...["name", "value", "delta", "rating", "id", "navigationType", "timestamp"],
  ...["$current_url", "$session_id", "$window_id"],
]);

function cleanValue(key: string, value: unknown, origin: string): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    if (key === "$elements_chain") return cleanElementsChain(value, origin);
    if (key.endsWith("pathname")) return isAnalyticsPath(value) ? value : undefined;
    return HAS_SCHEME.test(value) ? cleanUrl(value, origin) : value;
  }
  // Only a web vital is an object.
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([name]) => SENT_VITAL_PROPERTIES.has(name))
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
