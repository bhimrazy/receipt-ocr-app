import "server-only";
import {
  adoptPasskeySession,
  endOtherSessions,
  findPasskey,
  forgetFactorProofs,
  forgetTrustedDevices,
  loadTotpSecret,
  replacePreviousSession,
  TRUST_DEVICE_STORED_PREFIX,
  TWO_STEP_STORED_PREFIX,
  type StepUpAction,
} from "@receipt-ocr/core";
import { createHash } from "node:crypto";
import {
  backupCodesRegeneratedEmail,
  passkeyAddedEmail,
  passkeyRemovedEmail,
  twoFactorDisabledEmail,
  twoFactorEnabledEmail,
  type SendEmailInput,
} from "@receipt-ocr/email";
import { APIError, getSessionFromCtx, isAPIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { passkey } from "@better-auth/passkey";
import { authMethodFor } from "./auth-method";
import { passkeyLabel } from "./passkey-label";
import { SITE_NAME } from "./site";
import { emailContext, resetPasswordUrl } from "./env";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";
import { clientIp } from "./http";
import { checkStepUp, loadAdminAccess, STEP_UP_MESSAGES, STEP_UP_REQUIRED } from "./step-up-check";
import {
  ADMIN_VERIFY_MESSAGE,
  ADMIN_VERIFY_REQUIRED,
  hasAdminRole,
  isAdminEndpoint,
  isImpersonationBlocked,
  stepUpActionFor,
} from "./step-up-paths";

/**
 * The name authenticator apps and passkey managers show. Each entry keeps the label it was
 * enrolled with, so it must be the final spelling.
 */
const ISSUER = SITE_NAME;

/**
 * Two-factor sign-in and step-up wiring for Better Auth, kept out of auth.ts
 * so that file only plugs these in.
 */

type HookContext = Parameters<typeof getSessionFromCtx>[0] & {
  path: string;
  body?: unknown;
  request?: Request;
};
/** In `hooks.after`, Better Auth puts the endpoint's result on the context. */
type AfterContext = HookContext & {
  context: { returned?: unknown };
  /** Merged in from the before-hook's returned context. */
  removedPasskeyLabel?: string;
};

type Deliver = (input: SendEmailInput) => Promise<void>;

/**
 * Never called by the app. get-totp-uri returns the decrypted TOTP secret; verify-password answers
 * whether a guess is the password, with no per-account limit.
 */
const BLOCKED = new Set(["/two-factor/get-totp-uri", "/verify-password"]);

/**
 * The plugin counts failures and locks out only on the sign-in path; with a session these answer
 * right or wrong without limit. The app needs them with a session only to finish enrolling an
 * authenticator (verify-totp), and step-up calls verify-backup-code from the server after claiming
 * its own attempt.
 */
async function refuseSessionFactorCheck(ctx: HookContext, userId: string) {
  if (!ctx.request) return;
  if (ctx.path === "/two-factor/verify-backup-code") throw new APIError("NOT_FOUND");
  if (ctx.path !== "/two-factor/verify-totp") return;
  if (await runtime.runPromise(loadTotpSecret(userId))) throw new APIError("NOT_FOUND");
}

/** Defaults kept: 6-digit / 30 s TOTP, 10 encrypted backup codes, 10-min challenge, lockout 10 / 15 min. */
export const twoFactorPlugin = () =>
  twoFactor({
    issuer: ISSUER,
    // Google/GitHub-only users have no password to confirm with; anyone with one still needs it.
    allowPasswordless: true,
    // Opt-in per sign-in ("Trust this device for 30 days"); revoked in full on disable or reset.
    trustDeviceMaxAge: 30 * 24 * 60 * 60,
  });

/**
 * Passkeys for the site's own host only: rpID and origin come from
 * BETTER_AUTH_URL (production: receipt-ocr.bhimraj.com.np). Changing the host
 * later orphans every passkey. A preview works only on the host its
 * BETTER_AUTH_URL names. User verification (PIN, fingerprint, face) is required.
 */
export const passkeyPlugin = (appUrl: string) => {
  const url = new URL(appUrl);
  return passkey({
    rpID: url.hostname,
    rpName: ISSUER,
    origin: url.origin,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
};

const hashedUnder = (prefix: string) => ({
  hash: async (identifier: string) =>
    `${prefix}${createHash("sha256").update(identifier).digest("base64url")}`,
});

/**
 * `verification.storeIdentifier`: a SHA-256 at rest. The two-factor plugin's rows go under a prefix
 * so forgetTrustedDevices can delete those alone. The keys are how the plugin's own identifiers
 * start.
 */
export const verificationIdentifiers = {
  default: "hashed" as const,
  overrides: {
    "trust-device-": hashedUnder(TRUST_DEVICE_STORED_PREFIX),
    "2fa-": hashedUnder(TWO_STEP_STORED_PREFIX),
  },
};

/** Sign-ins that create a session while the browser may still hold one (passkey: see below). */
const isSignIn = (path: string) =>
  path === "/sign-in/email" || path === "/sign-in/social" || path.startsWith("/callback/");

/**
 * For `hooks.after`: a sign-in from a browser already signed in as the same
 * user replaces that session instead of leaving it alive next to the new one.
 */
export async function replaceSessionOnSignIn(ctx: AfterContext) {
  if (!isSignIn(ctx.path) || isAPIError(ctx.context.returned)) return;
  const created = ctx.context.newSession;
  if (!created) return;
  const previousToken = await ctx.getSignedCookie(
    ctx.context.authCookies.sessionToken.name,
    ctx.context.secret,
  );
  if (!previousToken || previousToken === created.session.token) return;
  const { replaced } = await runtime.runPromise(
    replacePreviousSession({
      previousToken,
      sessionId: created.session.id,
      userId: created.user.id,
    }),
  );
  if (replaced) {
    logger.info({ event: "auth.session_replaced", unit: "log", user_id: created.user.id });
  }
}

export const authMethodSessionField = {
  authMethod: { type: "string", required: false, input: false },
} as const;

/** For `databaseHooks.session.create.before`: how this session was created. */
export const authMethodOf = (
  session: { authMethod?: string | null },
  ctx: { path?: string } | null | undefined,
) => authMethodFor(ctx?.path, session.authMethod);

/** Sends a security notice without ever failing the change it reports. */
async function notify(deliver: Deliver, input: SendEmailInput, kind: string) {
  try {
    await deliver(input);
  } catch (error) {
    logger.error({
      event: "auth.security_email_failed",
      unit: "log",
      kind,
      error: errorFields(error),
    });
  }
}

/** Refuses a write from a session an admin started as this user. */
export function refuseImpersonation({ session }: { session: Record<string, unknown> }) {
  if (!session.impersonatedBy) return;
  throw new APIError("FORBIDDEN", {
    message: STEP_UP_MESSAGES.impersonating,
    code: "IMPERSONATING",
  });
}

/**
 * Called first in `hooks.before` for every auth endpoint: refuses factor
 * changes and account writes from an impersonation session, and requires a fresh step-up for the
 * endpoints listed in step-up-paths (account deletion, email and password
 * change, 2FA disable, admin calls…). Returns the action that passed, if any.
 */
export async function stepUpGate(ctx: HookContext): Promise<StepUpAction | null> {
  if (BLOCKED.has(ctx.path)) throw new APIError("NOT_FOUND");
  const action = stepUpActionFor(ctx.path, ctx.body);
  const blocked = isImpersonationBlocked(ctx.path);
  const admin = isAdminEndpoint(ctx.path);
  if (!action && !blocked && !admin) return null;
  const session = await getSessionFromCtx(ctx);
  if (!session) return null; // the endpoint answers 401 (or runs a sign-in step) itself
  if (blocked) refuseImpersonation(session);
  await refuseSessionFactorCheck(ctx, session.user.id);
  // The same second-factor gate requireAdmin applies to /admin pages, for reads too. Non-admins
  // are refused by the admin plugin itself.
  if (admin && hasAdminRole(session.user.role)) {
    const access = await loadAdminAccess(session.session.id);
    if (access !== "ok") {
      logger.info({
        event: "auth.step_up_required",
        unit: "log",
        user_id: session.user.id,
        action: `admin.${ctx.path.slice("/admin/".length)}`,
        outcome: access,
      });
      throw new APIError("FORBIDDEN", {
        message: ADMIN_VERIFY_MESSAGE,
        code: ADMIN_VERIFY_REQUIRED,
      });
    }
  }
  if (!action) return null;
  const check = await checkStepUp(session.session.id, action);
  if (check.ok) return action;
  logger.info({
    event: "auth.step_up_required",
    unit: "log",
    user_id: session.user.id,
    action,
    outcome: check.reason,
  });
  throw new APIError("FORBIDDEN", {
    message: STEP_UP_MESSAGES[check.reason],
    code: STEP_UP_REQUIRED,
  });
}

/**
 * For `hooks.after`: drops each session's token from an admin session list sent over HTTP. Server
 * code calling `auth.api` directly (no request) keeps it, since revoking a session needs it.
 */
export function hideSessionTokens(ctx: AfterContext & { request?: Request }) {
  if (ctx.path !== "/admin/list-user-sessions" || !ctx.request) return;
  const returned = ctx.context.returned as { sessions?: unknown } | undefined;
  if (!returned || isAPIError(returned) || !Array.isArray(returned.sessions)) return;
  for (const listed of returned.sessions as Record<string, unknown>[]) delete listed.token;
}

/** Calls that remove a factor, or replace the backup codes. */
export const FACTOR_REMOVED = new Set([
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
  "/passkey/delete-passkey",
]);

/**
 * In `hooks.after`: what the user's other sessions proved with a factor stops counting once a
 * factor is gone. The removal has already happened, so a failure is logged.
 */
export async function forgetFactorProofsAfter(ctx: AfterContext) {
  if (!FACTOR_REMOVED.has(ctx.path) || isAPIError(ctx.context.returned)) return;
  // Turning two-step sign-in off replaces the caller's session. The new one keeps how it signed in,
  // not its step-up.
  const current = ctx.context.newSession ?? ctx.context.session;
  if (!current) return;
  const userId = current.user.id;
  try {
    await runtime.runPromise(forgetFactorProofs(userId, current.session.id));
  } catch (error) {
    logger.error({
      event: "auth.factor_proofs_forget_failed",
      unit: "log",
      user_id: userId,
      error: errorFields(error),
    });
  }
}

/**
 * Forgets trusted devices and ends sign-ins waiting for a two-step code. What the caller was doing
 * has already happened, so a failure is logged.
 */
export async function forgetDeviceTrust(userId: string) {
  try {
    await runtime.runPromise(forgetTrustedDevices(userId));
  } catch (error) {
    logger.error({
      event: "auth.trusted_devices_forget_failed",
      unit: "log",
      user_id: userId,
      error: errorFields(error),
    });
  }
}

/** Whom an admin call is about. Hooks see the raw body; the endpoints coerce the id to a string. */
export function adminTargetId(body: unknown): string | null {
  const raw = (body as { userId?: unknown } | undefined)?.userId;
  return raw === undefined || raw === null ? null : String(raw);
}

/** Admin calls that end all of a user's sessions, or replace their password. */
const ADMIN_FORGETS_TRUST = new Set([
  "/admin/ban-user",
  "/admin/revoke-user-sessions",
  "/admin/set-user-password",
]);

/** Calls that end all of the caller's sessions, or replace their backup codes. */
const FORGETS_OWN_TRUST = new Set(["/revoke-sessions", "/two-factor/generate-backup-codes"]);

/** Whose device trust ends with this call: an admin call's target, never the admin. */
function trustEndsFor(ctx: AfterContext) {
  if (ADMIN_FORGETS_TRUST.has(ctx.path)) return adminTargetId(ctx.body);
  const { revokeOtherSessions } = (ctx.body ?? {}) as { revokeOtherSessions?: unknown };
  const forgets =
    FORGETS_OWN_TRUST.has(ctx.path) ||
    (ctx.path === "/change-password" && revokeOtherSessions === true);
  return forgets ? ctx.context.session?.user.id : null;
}

/** In `hooks.after`. Turning two-step sign-in off, a reset and /revoke-other-sessions do their own. */
export async function forgetTrustAfter(ctx: AfterContext) {
  if (isAPIError(ctx.context.returned)) return;
  const userId = trustEndsFor(ctx);
  if (userId) await forgetDeviceTrust(userId);
}

/**
 * In `hooks.after` for /revoke-other-sessions. The endpoint works through a page of sessions, so
 * this ends all of them. An APIError thrown here replaces the endpoint's answer: nobody is told
 * their devices are signed out when that failed, and trying again is safe.
 *
 * Device trust and sign-ins waiting for a code go too, so a lost device needs a two-step code
 * again. A trust row doesn't say which device it is for, so this browser's goes with the rest.
 */
export async function signOutOthersAfter(ctx: AfterContext) {
  if (ctx.path !== "/revoke-other-sessions" || isAPIError(ctx.context.returned)) return;
  const current = ctx.context.session;
  if (!current) return;
  const userId = current.user.id;
  try {
    await runtime.runPromise(endOtherSessions(userId, current.session.id));
  } catch (error) {
    logger.error({
      event: "auth.other_sessions_end_failed",
      unit: "log",
      user_id: userId,
      error: errorFields(error),
    });
    throw new APIError("INTERNAL_SERVER_ERROR");
  }
  await forgetDeviceTrust(userId);
}

const AFTER_PATHS = new Set([
  "/two-factor/generate-backup-codes",
  "/passkey/verify-authentication",
  "/passkey/verify-registration",
  "/passkey/delete-passkey",
]);

export const PASSKEY_NAME_MAX = 60;
export const PASSKEY_NAME_TOO_LONG = `Name it in ${PASSKEY_NAME_MAX} characters or fewer.`;

/**
 * In `hooks.before` for the endpoints that store a passkey name (a query param when registering,
 * the body when renaming): the UI caps it at 60, so the server does too.
 */
export function guardPasskeyName(ctx: HookContext & { query?: unknown }) {
  const source = ctx.path === "/passkey/generate-register-options" ? ctx.query : ctx.body;
  const name = (source as { name?: unknown } | null | undefined)?.name;
  if (typeof name === "string" && name.length > PASSKEY_NAME_MAX) {
    throw new APIError("BAD_REQUEST", { message: PASSKEY_NAME_TOO_LONG });
  }
}

const passkeyIdOf = (body: unknown) => {
  const id = (body as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" ? id : null;
};

/**
 * In `hooks.before` for /passkey/delete-passkey, after its guards: the name for the notice, as the
 * hook's return value. Better Auth merges a returned `context` into the context `hooks.after`
 * sees, which is how the label survives the row's deletion.
 */
export async function rememberRemovedPasskey(ctx: HookContext) {
  const id = passkeyIdOf(ctx.body);
  if (!id) return;
  const current = await getSessionFromCtx(ctx);
  if (!current) return;
  const row = await runtime.runPromise(findPasskey(current.user.id, id));
  if (row) return { context: { removedPasskeyLabel: passkeyLabel(row) } };
}

/**
 * After a successful factor change: tell the user. After a passkey check: the
 * new session counts as a passed step-up and replaces the one it came from.
 */
export async function factorChangedAfter(ctx: AfterContext, deliver: Deliver) {
  if (!AFTER_PATHS.has(ctx.path)) return;
  const removedLabel = ctx.removedPasskeyLabel ?? "Passkey";
  if (isAPIError(ctx.context.returned)) return;
  if (ctx.path === "/passkey/verify-authentication") {
    const created = ctx.context.newSession;
    if (!created) return;
    const previousToken = await ctx.getSignedCookie(
      ctx.context.authCookies.sessionToken.name,
      ctx.context.secret,
    );
    await runtime.runPromise(
      adoptPasskeySession({
        previousToken:
          previousToken && previousToken !== created.session.token ? previousToken : null,
        sessionId: created.session.id,
        userId: created.user.id,
        ip: ctx.headers ? clientIp({ headers: ctx.headers }) : null,
      }),
    );
    return;
  }
  const user = ctx.context.session?.user;
  if (!user) return;
  if (ctx.path === "/two-factor/generate-backup-codes") {
    logger.info({ event: "auth.backup_codes_regenerated", unit: "log", user_id: user.id });
    await notify(
      deliver,
      {
        to: user.email,
        ...backupCodesRegeneratedEmail(emailContext, { resetUrl: resetPasswordUrl() }),
      },
      "backup_codes",
    );
  } else if (ctx.path === "/passkey/verify-registration") {
    logger.info({ event: "auth.passkey_added", unit: "log", user_id: user.id });
    const added = ctx.context.returned as { name?: string | null; aaguid?: string | null };
    await notify(
      deliver,
      {
        to: user.email,
        ...passkeyAddedEmail(emailContext, {
          resetUrl: resetPasswordUrl(),
          passkeyName: passkeyLabel(added ?? {}),
        }),
      },
      "passkey_added",
    );
  } else {
    logger.info({ event: "auth.passkey_removed", unit: "log", user_id: user.id });
    await notify(
      deliver,
      {
        to: user.email,
        ...passkeyRemovedEmail(emailContext, {
          resetUrl: resetPasswordUrl(),
          passkeyName: removedLabel,
        }),
      },
      "passkey_removed",
    );
  }
}

/**
 * For `databaseHooks.user.update.after`: the twoFactor plugin flips
 * `twoFactorEnabled` on the first verified code and off on disable.
 */
export const twoFactorUserUpdated =
  (deliver: Deliver) =>
  async (
    user: { id: string; email: string; twoFactorEnabled?: boolean | null },
    ctx: { path?: string } | null,
  ) => {
    if (ctx?.path === "/two-factor/verify-totp" && user.twoFactorEnabled) {
      logger.info({ event: "auth.two_factor_enabled", unit: "log", user_id: user.id });
      await notify(
        deliver,
        {
          to: user.email,
          ...twoFactorEnabledEmail(emailContext, { resetUrl: resetPasswordUrl() }),
        },
        "two_factor_enabled",
      );
    }
    if (ctx?.path === "/two-factor/disable" && !user.twoFactorEnabled) {
      // Better Auth forgets only this device's trust; this forgets the others and ends sign-ins
      // waiting for a code.
      await forgetDeviceTrust(user.id);
      logger.info({ event: "auth.two_factor_disabled", unit: "log", user_id: user.id });
      await notify(
        deliver,
        {
          to: user.email,
          ...twoFactorDisabledEmail(emailContext, { resetUrl: resetPasswordUrl(), byAdmin: false }),
        },
        "two_factor_disabled",
      );
    }
  };
