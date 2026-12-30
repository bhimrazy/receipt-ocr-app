import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { verifyJWT } from "better-auth/crypto";
import { unverifiedClaims } from "./link-claims";

/**
 * An opened email-change link, kept in the browser until the account it belongs to is signed in and
 * confirms on /change-email. It holds the token as mailed: every read checks the signature again.
 * `__Host-` so a sibling subdomain can't plant one.
 */
export const EMAIL_CHANGE_COOKIE = "__Host-email-change";
export const emailChangeCookieOptions = {
  httpOnly: true,
  secure: true,
  // Lax: the link is a top-level navigation from a mail client, and so is Google's return.
  sameSite: "lax",
  path: "/",
  // The link's own lifetime. One opened late outlives it here, so the page can say it expired.
  maxAge: 60 * 60,
} as const;

/**
 * The one token the /change-email action is applying. Better Auth's /verify-email runs an
 * email-change link only inside this, which no request can set.
 */
export const applyingEmailChange = new AsyncLocalStorage<string>();

/** `approve`: from the current address, mails the new one. `confirm`: from there, changes it. */
export type EmailChangeStep = "approve" | "confirm";

export interface EmailChangeClaims {
  step: EmailChangeStep;
  userId: string;
  email: string;
  newEmail: string;
}

// Better Auth no longer mails links without a `requestType`, so they count as broken.
const STEPS: Record<string, EmailChangeStep> = {
  "change-email-confirmation": "approve",
  "change-email-verification": "confirm",
};

export async function readEmailChangeToken(
  token: string,
  secret: string,
): Promise<EmailChangeClaims | "expired" | "broken"> {
  const claims = await verifyJWT<Record<string, unknown>>(token, secret);
  if (!claims) {
    // A bad signature with a past expiry reads as expired; that reveals nothing either way.
    const exp = unverifiedClaims(token)?.exp;
    return typeof exp === "number" && exp * 1000 < Date.now() ? "expired" : "broken";
  }
  const { email, updateTo, userId, requestType } = claims;
  const step = typeof requestType === "string" ? STEPS[requestType] : undefined;
  if (!step || typeof userId !== "string") return "broken";
  if (typeof email !== "string" || typeof updateTo !== "string" || !updateTo) return "broken";
  return { step, userId, email: email.toLowerCase(), newEmail: updateTo.toLowerCase() };
}
