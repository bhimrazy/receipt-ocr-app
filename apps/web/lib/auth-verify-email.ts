import "server-only";
import type { TakeOverInput } from "@receipt-ocr/core";
import type { GenericEndpointContext } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import { eq, passkey, user, type DbClient } from "@receipt-ocr/db";
import { logger } from "./log";
import { confirmationCallback, confirmationPage } from "./confirmation-return";
import { cleanDisplayName } from "./display-name";
import {
  applyingEmailChange,
  EMAIL_CHANGE_COOKIE,
  emailChangeCookieOptions,
  readEmailChangeToken,
} from "./email-change-link";
import { unverifiedClaims } from "./link-claims";
import { CHANGE_EMAIL_PAGE } from "./redirect";
import {
  confirmClaim,
  openSignUpProof,
  sealSignUpProof,
  signUpProofCookie,
  type SealKey,
} from "./signup-proof";

/**
 * Where a confirmation link lands when it can't sign the user in: /sign-in with a notice, keeping
 * the page the link was going to send them to after sign-in.
 */
export function signInAfterVerification(callbackURL: unknown): string {
  const params = new URLSearchParams({ redirect: confirmationPage(callbackURL), verified: "1" });
  return `/sign-in?${params.toString()}`;
}

/**
 * For `databaseHooks.session.create.before`. The auto sign-in after /verify-email is refused for a
 * user with an authenticator app or a passkey: the address is confirmed and the link sends them to
 * sign in, where the factor is asked for. Throwing the redirect from here leaves `email_verified` set, because
 * Better Auth writes it before it creates the session.
 */
export async function refuseVerifyEmailSignInWithFactor(
  db: DbClient,
  userId: string,
  ctx: GenericEndpointContext | null | undefined,
): Promise<void> {
  if (ctx?.path !== "/verify-email") return;
  const [row] = await db
    .select({ twoFactorEnabled: user.twoFactorEnabled, passkeyId: passkey.id })
    .from(user)
    .leftJoin(passkey, eq(passkey.userId, user.id))
    .where(eq(user.id, userId))
    .limit(1);
  if (!row || (!row.twoFactorEnabled && !row.passkeyId)) return;
  logger.info({
    event: "auth.verify_email_sign_in_refused",
    unit: "log",
    user_id: userId,
    outcome: "second_factor",
  });
  const callbackURL = (ctx.query as { callbackURL?: unknown } | undefined)?.callbackURL;
  throw ctx.redirect(signInAfterVerification(callbackURL));
}

interface GateDeps {
  key: SealKey;
  /** `emailAndPassword.requireEmailVerification`; without it unconfirmed accounts are live. */
  required: boolean;
  hash: (password: string) => Promise<string>;
  takeOver: (input: TakeOverInput) => Promise<boolean>;
}

export const CONFIRM_EMAIL_PATH = "/confirm-email";

/**
 * For `emailVerification.beforeEmailVerification`: Better Auth has checked the link (signature,
 * expiry, user id, not yet confirmed) and written nothing yet. Every first confirmation hands the
 * account over through `takeOverUnverified`, which removes every earlier way in:
 *
 * - from the /confirm-email action, with the password chosen there;
 * - in a browser holding a sign-up proof for this address, with the password and name sealed in it;
 * - anywhere else (another browser, a mail scanner) nothing is written and the link goes on to
 *   /confirm-email.
 */
export async function verificationGate(
  target: { id: string; email: string },
  request: Request | undefined,
  deps: GateDeps,
): Promise<void> {
  if (!deps.required) return;
  const claim = confirmClaim.getStore();
  const proof = claim ? null : await openSignUpProof(request?.headers.get("cookie"), deps.key);
  const source = claim
    ? { hash: await deps.hash(claim.password), name: claim.name, kind: "confirm_page" }
    : proof?.email === target.email.toLowerCase()
      ? { hash: proof.passwordHash, name: proof.name, kind: "same_browser" }
      : null;
  if (source) {
    const tookOver = await deps.takeOver({
      userId: target.id,
      email: target.email,
      password: { hash: source.hash },
      ...(source.name ? { name: source.name } : {}),
    });
    if (claim) claim.tookOver = tookOver;
    if (!tookOver) throw new APIError("BAD_REQUEST", { code: "INVALID_TOKEN" });
    logger.info({
      event: "auth.signup_claimed",
      unit: "log",
      user_id: target.id,
      kind: source.kind,
    });
    return;
  }
  const link = request ? new URL(request.url).searchParams : new URLSearchParams();
  const next = new URLSearchParams({ token: link.get("token") ?? "" });
  const callbackURL = link.get("callbackURL");
  if (callbackURL) next.set("callbackURL", confirmationCallback(callbackURL));
  throw new APIError("FOUND", undefined, { Location: `${CONFIRM_EMAIL_PATH}?${next.toString()}` });
}

/** A confirmation email's link with its return page passed through `confirmationCallback`. */
export function confirmationLinkUrl(link: string): string {
  const url = new URL(link);
  url.searchParams.set("callbackURL", confirmationCallback(url.searchParams.get("callbackURL")));
  return url.toString();
}

/**
 * In `hooks.before` for the endpoints that build a confirmation link or open one. Better Auth uses
 * `callbackURL` as the request has it, so it passes through `confirmationCallback` first.
 */
export function ownReturnPage(ctx: GenericEndpointContext) {
  const where = ctx.path === "/verify-email" ? "query" : "body";
  const input = ctx[where] as { callbackURL?: unknown } | undefined;
  if (typeof input?.callbackURL !== "string") return;
  const callbackURL = confirmationCallback(input.callbackURL);
  return { context: { [where]: { ...input, callbackURL } } };
}

const RESET_PAGE = "/reset-password";

/**
 * In `hooks.before` for asking for a reset link and for opening one: it always returns to our
 * page, whatever the request or the link names.
 */
export const ownResetPage = (ctx: GenericEndpointContext) =>
  ctx.path === "/request-password-reset"
    ? { context: { body: { ...ctx.body, redirectTo: RESET_PAGE } } }
    : { context: { query: { ...ctx.query, callbackURL: RESET_PAGE } } };

/** Whether /verify-email went through: not on to /confirm-email, and not back with an error. */
function linkConfirmed(returned: unknown): boolean {
  if (!isAPIError(returned)) return true;
  const location = new Headers(returned.headers).get("location");
  if (!location) return false;
  const target = new URL(location, "http://local.invalid");
  return target.pathname !== CONFIRM_EMAIL_PATH && !target.searchParams.has("error");
}

type AfterHookContext = GenericEndpointContext & {
  path: string;
  body?: unknown;
  context: GenericEndpointContext["context"] & { returned?: unknown };
};

/**
 * In `hooks.after`, while confirmation is required. Every sign-up response, for a new address or
 * one that already has an account, seals what was typed into the proof cookie: the same work and
 * the same headers either way. The right password on an unconfirmed account does the same,
 * because that answer sends a fresh link. The proof is cleared once its own address is confirmed;
 * an expired or damaged link keeps it, so the next link still needs no password here.
 */
export async function proveSignUpBrowser(
  db: DbClient,
  ctx: AfterHookContext,
  deps: { required: boolean; hash: (password: string) => Promise<string> },
) {
  if (!deps.required) return;
  const returned = ctx.context.returned;
  const { name: cookie, options } = signUpProofCookie;
  if (ctx.path === "/verify-email") {
    if (!ctx.getCookie(cookie) || !linkConfirmed(returned)) return;
    // Another account's link opened in this browser leaves this sign-up's proof alone.
    const proof = await openSignUpProof(ctx.headers?.get("cookie"), ctx.context.secretConfig);
    const token = (ctx.query as { token?: unknown } | undefined)?.token;
    const claims = typeof token === "string" ? unverifiedClaims(token) : null;
    if (proof && (claims?.updateTo || claims?.email !== proof.email)) return;
    ctx.setCookie(cookie, "", { ...options, maxAge: 0 });
    return;
  }
  const body = ctx.body as
    { email?: unknown; password?: unknown; name?: unknown; callbackURL?: unknown } | undefined;
  if (typeof body?.email !== "string" || typeof body.password !== "string") return;
  let name: string | undefined;
  if (ctx.path === "/sign-up/email" && !isAPIError(returned)) {
    name = typeof body.name === "string" ? cleanDisplayName(body.name) : "";
  } else if (
    ctx.path === "/sign-in/email" &&
    isAPIError(returned) &&
    returned.body?.code === "EMAIL_NOT_VERIFIED"
  ) {
    const [row] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.email, body.email.trim().toLowerCase()))
      .limit(1);
    name = row?.name;
  }
  if (name === undefined) return;
  const sealed = await sealSignUpProof(ctx.context.secretConfig, {
    email: body.email,
    name,
    passwordHash: await deps.hash(body.password),
    returnTo: typeof body.callbackURL === "string" ? body.callbackURL : "/sign-in",
  });
  ctx.setCookie(cookie, sealed, options);
}

/** Whether a verification token Better Auth made is for an email change (it carries `updateTo`). */
export const isEmailChangeToken = (token: string): boolean =>
  Boolean(unverifiedClaims(token)?.updateTo);

/**
 * What the link Better Auth has just confirmed was for, in `afterEmailVerification`; null when that
 * can't be read. Better Auth has checked the token's signature by then. The hook gets only the
 * request, and the /confirm-email and /change-email actions have none: there, their own store says.
 */
export function confirmedLink(request: Request | undefined): "sign-up" | "email-change" | null {
  if (applyingEmailChange.getStore()) return "email-change";
  if (confirmClaim.getStore()?.tookOver) return "sign-up";
  const token = request ? new URL(request.url).searchParams.get("token") : null;
  const claims = token ? unverifiedClaims(token) : null;
  if (typeof claims?.email !== "string") return null;
  return claims.updateTo ? "email-change" : "sign-up";
}

/**
 * In `hooks.before` for /verify-email: an email-change link goes into a cookie and on to
 * /change-email, where the account's own session confirms it; an expired one too, so the page can say
 * so. One that can't be used (not signed by us, or of no known type) clears the cookie instead, so
 * the page never shows an earlier link.
 */
export async function holdEmailChangeLink(ctx: GenericEndpointContext): Promise<void> {
  const token = (ctx.query as { token?: unknown } | undefined)?.token;
  if (typeof token !== "string" || !isEmailChangeToken(token)) return;
  if (applyingEmailChange.getStore() === token) return;
  const link = await readEmailChangeToken(token, ctx.context.secret);
  if (link === "broken") {
    ctx.setCookie(EMAIL_CHANGE_COOKIE, "", { ...emailChangeCookieOptions, maxAge: 0 });
  } else {
    ctx.setCookie(EMAIL_CHANGE_COOKIE, token, emailChangeCookieOptions);
  }
  throw ctx.redirect(CHANGE_EMAIL_PAGE);
}

/**
 * The link in the "you already have an account" email. Whoever filled in the sign-up form chose
 * its return page, so only an invitation is kept; anything else opens plain /sign-in.
 */
export function accountExistsPath(callbackURL: string): string {
  const page = confirmationPage(callbackURL);
  return page.startsWith("/accept-invitation/")
    ? `/sign-in?redirect=${encodeURIComponent(page)}`
    : "/sign-in";
}

/** The return page a sign-up asked for (its `callbackURL`), from the request Better Auth cloned. */
export async function signUpCallbackURL(request: Request | undefined): Promise<string> {
  try {
    const body = (await request?.json()) as { callbackURL?: unknown } | undefined;
    if (typeof body?.callbackURL === "string") return confirmationCallback(body.callbackURL);
  } catch {
    // An unreadable body falls back to the default page.
  }
  return "/sign-in";
}
