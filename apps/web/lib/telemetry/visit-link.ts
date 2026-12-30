import "server-only";
import type { GenericEndpointContext } from "better-auth";
import { parseCookies } from "better-auth/cookies";
import { signedUpHere } from "../account-counts";
import { CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS, LINKED_VISITS_COOKIE } from "../consent/config";
import { consentFeatures, visitorPostHog } from "../consent/env";
import { allowedTools, parseConsent } from "../consent/state";
import { authEnv } from "../env";
import { errorFields, logger } from "../log";
import { productEventsOn, signUpMethod, VISITOR_ID } from "./analytics";

export interface Visitor {
  /** The browser. Survives `posthog.reset()`, so it is the same for every account made in it. */
  deviceId: string;
  /** Whose earlier visits become the new account's; absent when another account has them. */
  visitorId?: string;
}

/**
 * The visitor id posthog-js keeps in this browser, for a sign-up. Null when the visitor declined
 * analytics or sends a privacy signal, by the browser's own rule, even if an old cookie is still
 * there; and when PostHog is off or its cookie isn't one we can read.
 */
export function visitorOf(headers: Headers | undefined): Visitor | null {
  const cookieHeader = headers?.get("cookie");
  if (!headers || !cookieHeader || !visitorPostHog) return null;
  try {
    const cookies = parseCookies(cookieHeader);
    const signals = { gpc: headers.get("sec-gpc") === "1", dnt: headers.get("dnt") === "1" };
    const consent = parseConsent(cookies.get(CONSENT_COOKIE), Math.floor(Date.now() / 1000));
    if (!allowedTools(consent, signals, consentFeatures).analytics) return null;
    const stored = JSON.parse(cookies.get(`ph_${visitorPostHog.key}_posthog`) ?? "null") as {
      distinct_id?: unknown;
      $device_id?: unknown;
    } | null;
    const visitorId = stored?.distinct_id;
    const deviceId = stored?.$device_id;
    if (typeof visitorId !== "string" || !VISITOR_ID.test(visitorId)) return null;
    if (typeof deviceId !== "string" || !VISITOR_ID.test(deviceId)) return null;
    return cookies.has(LINKED_VISITS_COOKIE) ? { deviceId } : { deviceId, visitorId };
  } catch {
    // Someone else's or a damaged cookie.
    return null;
  }
}

/**
 * The visitor whose request created an account: an email, Google or GitHub sign-up. Null for any
 * other way, such as an admin creating a user, whose browser isn't the new user's.
 */
export function signUpVisitor(ctx: GenericEndpointContext | null | undefined): Visitor | null {
  if (!ctx || signUpMethod(ctx.path, (ctx.params as { id?: string } | undefined)?.id) === "other") {
    return null;
  }
  return visitorOf(ctx.headers ?? ctx.request?.headers);
}

/**
 * For `hooks.after`: tells the browser that its visits so far belong to an account, so it takes a
 * new visitor id for the next ones (`separateNextVisits`). Like the device cookie, set after every
 * email sign-up, for a new address or not, and only while the server sends the link.
 */
export function markVisitsLinked(ctx: Parameters<typeof signedUpHere>[0]): void {
  try {
    if (!productEventsOn() || !signedUpHere(ctx) || !signUpVisitor(ctx)) return;
    ctx.setCookie(LINKED_VISITS_COOKIE, "1", {
      // Read and deleted by the page.
      httpOnly: false,
      secure: new URL(authEnv.betterAuthUrl).protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: CONSENT_MAX_AGE_SECONDS,
    });
  } catch (error) {
    logger.error({ event: "auth.visit_link_failed", unit: "log", error: errorFields(error) });
  }
}
