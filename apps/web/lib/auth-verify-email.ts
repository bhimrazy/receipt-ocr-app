import "server-only";
import type { TakeOverInput } from "@receipt-ocr/core";
import type { GenericEndpointContext } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import { eq, passkey, user, type DbClient } from "@receipt-ocr/db";
import { logger } from "./log";
import { safeRedirect } from "./redirect";
import { cleanDisplayName } from "./display-name";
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
  const target = safeRedirect(typeof callbackURL === "string" ? callbackURL : undefined);
  const url = new URL(target, "http://local.invalid");
  const params =
    url.pathname === "/sign-in"
      ? url.searchParams
      : new URLSearchParams({ redirect: `${url.pathname}${url.search}` });
  params.set("verified", "1");
  return `/sign-in?${params.toString()}`;
}

/**
 * For `databaseHooks.session.create.before`. Better Auth's auto sign-in after /verify-email
 * creates a session without asking for a second factor, so for a user with an authenticator app
 * or a passkey it is refused: the address is confirmed and the link sends them to sign in, where
 * the factor is asked for. Throwing the redirect from here leaves `email_verified` set, because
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
  if (callbackURL) next.set("callbackURL", callbackURL);
  throw new APIError("FOUND", undefined, { Location: `${CONFIRM_EMAIL_PATH}?${next.toString()}` });
}

/**
 * Where to go once the account is confirmed: the page the link was going to show after sign-in.
 */
export function afterConfirmation(callbackURL: string | null | undefined): string {
  const target = safeRedirect(callbackURL ?? undefined);
  const url = new URL(target, "http://local.invalid");
  if (url.pathname !== "/sign-in") return target;
  return safeRedirect(url.searchParams.get("redirect") ?? undefined);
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
 * because that answer sends a fresh link. A used proof is cleared once the link has confirmed.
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
    const location = isAPIError(returned) ? new Headers(returned.headers).get("location") : null;
    const confirmed =
      !isAPIError(returned) || (location && !location.startsWith(CONFIRM_EMAIL_PATH));
    if (confirmed && ctx.getCookie(cookie)) ctx.setCookie(cookie, "", { ...options, maxAge: 0 });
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
export function isEmailChangeToken(token: string): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) return false;
    return Boolean(
      (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { updateTo?: unknown })
        .updateTo,
    );
  } catch {
    return false;
  }
}

/** The return page a sign-up asked for (its `callbackURL`), from the request Better Auth cloned. */
export async function signUpCallbackURL(request: Request | undefined): Promise<string> {
  try {
    const body = (await request?.json()) as { callbackURL?: unknown } | undefined;
    if (typeof body?.callbackURL === "string") return safeRedirect(body.callbackURL);
  } catch {
    // An unreadable body falls back to the default page.
  }
  return "/sign-in";
}
