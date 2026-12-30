import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { clearRateLimit, hitRateLimit, mailboxKey } from "@receipt-ocr/core";
import { ipLimiterKey } from "./ip-limiter-key";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";

/**
 * Auth emails of one kind per hour: to one address, or for a requested kind to one address from
 * one client IP.
 */
export const AUTH_EMAILS_PER_HOUR = 3;
/** Requested emails of one kind one address may receive per hour, whoever asks. */
export const REQUESTED_EMAILS_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

/**
 * `delete-account` and `change-email` need the account's own session. `account-exists` doesn't,
 * but it only tells people about an account they can already sign in to or reset.
 */
export type AuthEmailKind = "delete-account" | "change-email" | "account-exists";
/** Emails someone signed out needs to get in, and that anyone can ask for by typing the address. */
export type RequestedEmailKind = "password-reset" | "verification";

/**
 * Per-address cap for Better Auth's email hooks. Better Auth limits these
 * endpoints per IP only, so many IPs could still flood one inbox.
 *
 * The caller skips the send instead of throwing: an error would only happen for
 * addresses that have an account, which would reveal that they do. The address
 * is hashed so the rate-limit table holds no email addresses. A limiter failure
 * lets the email through; refusing would break sign-up and reset with the DB.
 */
export const allowAuthEmail = (kind: AuthEmailKind, email: string): Promise<boolean> =>
  withinEmailCaps(kind, [[`email:${kind}:${digestOf(email)}`, AUTH_EMAILS_PER_HOUR]]);

/**
 * `allowAuthEmail` for a requested kind: each client IP has its own count for an address, under a
 * looser one for the address as a whole. The IP's count comes first, so its refused requests
 * don't use up the address's.
 */
export function allowRequestedEmail(
  kind: RequestedEmailKind,
  email: string,
  ip: string | null,
): Promise<boolean> {
  const key = `email:${kind}:${digestOf(email)}`;
  return withinEmailCaps(kind, [
    [ipLimiterKey(key, ip), AUTH_EMAILS_PER_HOUR],
    [key, REQUESTED_EMAILS_PER_HOUR],
  ]);
}

async function withinEmailCaps(kind: string, caps: [key: string, max: number][]) {
  try {
    let allowed = true;
    for (const [key, max] of caps) {
      ({ allowed } = await runtime.runPromise(hitRateLimit(key, HOUR_MS, max)));
      if (!allowed) break;
    }
    if (!allowed) logger.info({ event: "auth.email_rate_limited", unit: "log", kind });
    return allowed;
  } catch (error) {
    logger.error({
      event: "auth.email_rate_limit_failed",
      unit: "log",
      kind,
      error: errorFields(error),
    });
    return true;
  }
}

/**
 * Contact-form auto-replies: per recipient mailbox (`mailboxKey`, so aliases share the one reply)
 * and per sending IP, in one day. Sign-in and auth mail count exact addresses, so an alias can't
 * lock someone out; invitations count mailboxes too, but per inviter.
 */
export const CONTACT_REPLY_LIMITS = {
  windowMs: 24 * 60 * 60 * 1000,
  perAddress: 1,
  perIp: 3,
} as const;

/**
 * Whether a contact-form submission (already past Turnstile) may get an auto-reply. The reply goes
 * to whatever address was typed, so both caps bound how much mail we can be made to send. The IP
 * counter is hit first, so an over-limit IP doesn't use up an address's one reply. Unlike auth
 * mail, a limiter failure skips the reply: the message itself still reaches support. Without a
 * client IP only the address cap applies (one shared bucket would silence everyone).
 */
export async function allowContactReply(email: string, ip: string | null): Promise<boolean> {
  const { windowMs, perAddress, perIp } = CONTACT_REPLY_LIMITS;
  try {
    if (ip) {
      const byIp = await runtime.runPromise(
        hitRateLimit(`contact-reply:ip:${digestOf(ip)}`, windowMs, perIp),
      );
      if (!byIp.allowed) return false;
    }
    const byAddress = await runtime.runPromise(
      hitRateLimit(`contact-reply:to:${digestOf(mailboxKey(email))}`, windowMs, perAddress),
    );
    return byAddress.allowed;
  } catch (error) {
    logger.error({
      event: "contact.reply_rate_limit_failed",
      unit: "log",
      error: errorFields(error),
    });
    return false;
  }
}

/**
 * For server code that sends a confirmation link through `auth.api`. The caller learns here that
 * the hook skipped the send because of the cap (Better Auth awaits the hook for a signed-in
 * resend, so the flag is set before the call returns). Such a call has no request, so one made for
 * someone signed out passes their `ip`; the others share a count nobody signed out can use up.
 */
export const verificationSend = new AsyncLocalStorage<{
  suppressed: boolean;
  /** Set once the email went out: approving an email change answers the same when the send fails. */
  sent?: boolean;
  ip?: string | null;
}>();

/** Sign-in attempts one address may make per window; a correct one resets the count. */
export const SIGN_IN_ATTEMPTS_PER_WINDOW = 10;
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Password-change attempts one user may make per window. */
export const PASSWORD_CHANGES_PER_WINDOW = 10;
/** Passwords one address's confirmation links may submit on /confirm-email per window. */
export const PASSWORD_CHOICES_PER_WINDOW = 10;

export const digestOf = (value: string) =>
  createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
const signInKey = (email: string) => `signin-fail:${digestOf(email)}`;

/**
 * Counts a sign-in attempt for this address before the password is checked, and says whether it
 * may proceed. The increment and the check are one atomic statement, so parallel requests can't
 * each slip in a guess while the count is still low. Same answer whether or not an account exists.
 *
 * The window is fixed from the first attempt and blocked attempts don't extend it, so a lock
 * ends at most 15 minutes later: no permanent lockout. Only a correct sign-in or a completed
 * password reset clears the counter (`clearSignInAttempts`): a reset needs the emailed link, and
 * makes earlier guesses worthless. Trade-off: someone who knows an address can keep it blocked by
 * sending 10 bad passwords per window from many IPs (Better Auth's per-IP limit still applies).
 * The owner still has password reset and OAuth, and it costs the attacker steady traffic. A
 * limiter failure lets the attempt through, as `allowAuthEmail` does.
 */
export async function allowSignInAttempt(email: string): Promise<boolean> {
  try {
    const { allowed } = await runtime.runPromise(
      hitRateLimit(signInKey(email), SIGN_IN_WINDOW_MS, SIGN_IN_ATTEMPTS_PER_WINDOW),
    );
    if (!allowed) logger.info({ event: "auth.sign_in_locked", unit: "log" });
    return allowed;
  } catch (error) {
    logger.error({ event: "auth.sign_in_limit_failed", unit: "log", error: errorFields(error) });
    return true;
  }
}

/** Forgets an address's attempts after a correct sign-in or a password reset. */
export async function clearSignInAttempts(email: string): Promise<void> {
  try {
    await runtime.runPromise(clearRateLimit(signInKey(email)));
  } catch (error) {
    logger.error({ event: "auth.sign_in_limit_failed", unit: "log", error: errorFields(error) });
  }
}

/** Counts a password-change attempt; false once the user is over the cap. */
export async function allowPasswordChange(userId: string): Promise<boolean> {
  try {
    const { allowed } = await runtime.runPromise(
      hitRateLimit(`pwchange:${userId}`, SIGN_IN_WINDOW_MS, PASSWORD_CHANGES_PER_WINDOW),
    );
    return allowed;
  } catch (error) {
    logger.error({ event: "auth.sign_in_limit_failed", unit: "log", error: errorFields(error) });
    return true;
  }
}

/**
 * Counts a password sent from /confirm-email, before it is hashed; false once the address is over
 * the cap. Call it only with the address of a link whose signature was checked: that link was
 * mailed to the address, so nobody else can use up its attempts.
 */
export async function allowPasswordChoice(email: string): Promise<boolean> {
  try {
    const { allowed } = await runtime.runPromise(
      hitRateLimit(
        `confirm-email:${digestOf(email)}`,
        SIGN_IN_WINDOW_MS,
        PASSWORD_CHOICES_PER_WINDOW,
      ),
    );
    return allowed;
  } catch (error) {
    logger.error({ event: "auth.sign_in_limit_failed", unit: "log", error: errorFields(error) });
    return true;
  }
}
