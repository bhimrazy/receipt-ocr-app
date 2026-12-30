import { AnalyticsExtensions } from "posthog-js/dist/extension-bundles";
import posthog from "posthog-js/dist/module.slim.no-external";
// Registers the web vitals observers, which the library would otherwise load from PostHog's CDN.
import "posthog-js/dist/web-vitals";
import { filterVisitorEvent } from "./visitor-events";
import { takeLinkedMark } from "./visitor-id";

/**
 * PostHog in the browser, public pages only. Import this file dynamically: it is the whole library.
 * The slim build has no recorder, surveys or feature flags in it and can't load a script, so
 * nothing switched on in the PostHog project can add them here.
 */
export function startVisitorAnalytics(
  { key, host, cookieDays }: { key: string; host: string; cookieDays: number | null },
  allowed: () => { visitCounts: boolean; analytics: boolean },
) {
  if (posthog.__loaded) return;
  posthog.init(key, {
    api_host: host,
    defaults: "2026-08-30",
    extensionClasses: {
      autocapture: AnalyticsExtensions.autocapture,
      historyAutocapture: AnalyticsExtensions.historyAutocapture,
      webVitalsAutocapture: AnalyticsExtensions.webVitalsAutocapture,
    },
    ...storage(cookieDays),
    // The default sets the cookie on the parent domain, which other sites share.
    cross_subdomain_cookie: false,
    disable_session_recording: true,
    disable_surveys: true,
    capture_heatmaps: false,
    // No request for flags or remote settings: what runs is what is written here.
    advanced_disable_flags: true,
    capture_performance: {
      web_vitals: true,
      web_vitals_attribution: false,
      network_timing: false,
    },
    autocapture: {
      // Whatever people fill in or answer, future forms included. The last two are PostHog's own
      // defaults, which this list replaces.
      css_selector_ignorelist: [
        "form",
        "[role=dialog]",
        ".ph-no-autocapture",
        "[data-ph-no-autocapture]",
      ],
    },
    // Runs before the first page view is sent.
    loaded: separateNextVisits,
    // A queue would go on sending for a few seconds after someone turns this off.
    request_batching: false,
    // Its localhost default creates a person profile.
    internal_or_test_user_hostname: null,
    before_send: (event) => {
      const { visitCounts, analytics } = allowed();
      // Until the store's listeners run, an event still has the ID withdrawn in another window.
      if (!visitCounts || (!analytics && posthog.config.persistence !== "memory")) return null;
      return filterVisitorEvent(event, location);
    },
  });
  // Back to a page kept from before a Google or GitHub sign-up: the library is still in its memory.
  window.addEventListener("pageshow", separateNextVisits);
}

/**
 * After a sign-up the visits so far are that account's, so the next ones get a visitor ID of their
 * own: whoever uses this browser next is not joined to it. The device ID stays the same.
 */
export function separateNextVisits() {
  if (posthog.__loaded && takeLinkedMark()) posthog.reset();
}

/** Follows a choice made while the library is on the page. Accepting keeps the current visit's ID. */
export function setVisitorCookie(cookieDays: number | null) {
  if (!posthog.__loaded) return;
  if ((posthog.config.persistence === "memory") === (cookieDays === null)) return;
  posthog.set_config(storage(cookieDays));
  // Moving to memory deletes the stored copy but goes on using the ID the visitor withdrew.
  if (cookieDays === null) posthog.reset(true);
}

/** Null keeps nothing on the device: a reload counts as a new visitor. */
function storage(cookieDays: number | null) {
  return cookieDays === null
    ? { persistence: "memory" as const }
    : { persistence: "localStorage+cookie" as const, cookie_expiration: cookieDays };
}
