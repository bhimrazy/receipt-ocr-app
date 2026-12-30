import "server-only";
import { parsePostHog } from "@/lib/telemetry/posthog-config";
import { parseGaMeasurementId } from "./config";
import type { ConsentFeatures } from "./state";

/**
 * Read on the server only and handed to the client as a prop, so a mistyped value never reaches
 * the bundle; only a valid id does. Fixed at build time (static pages and the CSP header both
 * come from the build).
 */
export const gaMeasurementId = parseGaMeasurementId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID);

/**
 * PostHog for visitors: the server's key and host, as next.config.ts read them at build. With the
 * runtime values, a page rendered per request could load it while the prebuilt privacy page and
 * the CSP header leave it out.
 */
export const visitorPostHog = parsePostHog({
  POSTHOG_KEY: process.env.VISITOR_POSTHOG_KEY,
  POSTHOG_HOST: process.env.VISITOR_POSTHOG_HOST,
});

/** What the policy pages describe; the same rules as ConsentManager's. */
export const consentFeatures: ConsentFeatures = {
  googleAnalytics: Boolean(gaMeasurementId),
  postHog: Boolean(visitorPostHog),
  visitCounts: process.env.VERCEL === "1" || Boolean(visitorPostHog),
};

/** Same rule as the Turnstile widget, which is inlined at build time. */
export const turnstileOn = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim());
