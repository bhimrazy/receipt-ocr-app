import "server-only";
import { standaloneFromCookies } from "./display-mode";
import { signUpEntryFor } from "./sign-up-entry";
import { countSignUp, rememberDeviceAccount } from "./account-counts";
import { authRateLimitRules } from "./auth-rate-limit";
import { SITE_NAME } from "./site";
import {
  accountPlan,
  countOtherAdmins,
  deleteUnusedUnverified,
  deleteWorkspace,
  endImpersonationsBy,
  endImpersonationsUnlessAdmin,
  ensurePersonalWorkspace,
  IMPERSONATION_SECONDS,
  impersonationEndsAt,
  prepareUserDeletion,
  workspacesBlockingDeletion,
  findProviderLink,
  releaseMemberGroups,
  takeOverUnverified,
  workspacePlan,
  type TakeOverInput,
} from "@receipt-ocr/core";
import { and, createDb, eq, member, schema, user as userTable } from "@receipt-ocr/db";
import {
  deleteAccountEmail,
  emailChangeEmail,
  invitationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  sendEmail,
  verificationEmail,
  signUpConfirmationEmail,
  accountExistsEmail,
  type SendEmailInput,
} from "@receipt-ocr/email";
import { betterAuth } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getOAuthState,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { deleteSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins/admin";
import { captcha } from "better-auth/plugins/captcha";
import { organization as organizationPlugin } from "better-auth/plugins/organization";
import { Cause, Option } from "effect";
import { isBootstrapAdmin } from "./admin-bootstrap";
import { refuseAdminWriteOverHttp } from "./admin-http";
import {
  accountCreated,
  accountDeleted,
  accountLinking,
  guardPasskeyDelete,
  guardUnlink,
  PROVIDER_TOKEN_PATHS,
  socialProviderOptions,
  withoutProviderTokens,
} from "./auth-accounts";
import {
  forgetEmailProofsOnChange,
  isStillEmailOf,
  noteEmailChange,
  queueBillingEmailOnChange,
} from "./auth-email-change";
import {
  adminTargetId,
  authMethodOf,
  authMethodSessionField,
  FACTOR_REMOVED,
  factorChangedAfter,
  forgetDeviceTrust,
  forgetFactorProofsAfter,
  forgetTrustAfter,
  guardPasskeyName,
  hideSessionTokens,
  refuseImpersonation,
  rememberRemovedPasskey,
  replaceSessionOnSignIn,
  signOutOthersAfter,
  passkeyPlugin,
  stepUpGate,
  twoFactorPlugin,
  twoFactorUserUpdated,
  verificationIdentifiers,
} from "./auth-two-factor";
import { CAPTCHA_ENDPOINTS } from "./captcha-endpoints";
import {
  accountExistsPath,
  confirmationLinkUrl,
  confirmedLink,
  isEmailChangeToken,
  ownResetPage,
  ownReturnPage,
  holdEmailChangeLink,
  proveSignUpBrowser,
  signUpCallbackURL,
  refuseVerifyEmailSignInWithFactor,
  verificationGate,
} from "./auth-verify-email";
import { emailSignUpFields, nameOnCreate, nameOnUpdate } from "./display-name";
import { ADMIN_ROLES } from "./step-up-paths";
import {
  assertCanCreateWorkspace,
  assertBuyerStays,
  assertInviterCanInvite,
  assertNoLiveSubscription,
  assertInviteRoom,
  assertMemberRoom,
  assertOwnerStays,
  assertWorkspaceRole,
  limitInvitations,
  validateWorkspaceName,
} from "./auth-guards";
import {
  allowAuthEmail,
  allowPasswordChange,
  allowRequestedEmail,
  allowSignInAttempt,
  clearSignInAttempts,
  type AuthEmailKind,
  verificationSend,
} from "./email-limits";
import {
  authEnabled,
  authEnv,
  emailContext,
  resetPasswordUrl,
  isProduction,
  requireEmailVerification,
  turnstileEnv,
} from "./env";
import { clientIp } from "./http";
import { errorFields, logger } from "./log";
import { mailer } from "./mailer";
import { hashPassword, verifyPassword } from "./password";
import { upgradePasswordHash } from "./password-upgrade";
import { refuseThrowawayEmail } from "./throwaway-email";
import { queueWelcomeEmail, welcomeAtCreation } from "./welcome";
import { CHANGE_EMAIL_PAGE, safeRedirect } from "./redirect";
import { runtime } from "./runtime";
import { SESSION_RENEW_AFTER_SECONDS, SESSION_SECONDS } from "./session-renewal";
import { wantsProductUpdates, requestProductUpdates } from "./newsletter";
import { noteCaller, signUpMethod, track } from "./telemetry/analytics";
import { noteLeaver, planBeforeDelete, trackAccountDeleted } from "./telemetry/deletions";
import { markVisitsLinked, signUpVisitor } from "./telemetry/visit-link";
import {
  DELETE_TOKEN_SECONDS,
  WORKSPACE_HAS_SUBSCRIPTION,
  WORKSPACE_NEEDS_OWNER,
  deleteConfirmUrl,
  hasDeleteToken,
  soleOwnerMessage,
  subscriptionMessage,
} from "./account-deletion";

export { authEnabled };

/**
 * Placeholder used only when auth is disabled (missing DATABASE_URL /
 * BETTER_AUTH_SECRET) so the module can still be imported at build time.
 * The pg pool connects lazily, so no connection is ever made: every caller is
 * expected to gate on `authEnabled` before hitting an auth endpoint.
 */
const PLACEHOLDER_DATABASE_URL = "postgres://placeholder:placeholder@localhost:5432/placeholder";
const PLACEHOLDER_SECRET = "auth-disabled-placeholder-secret-do-not-use-0000";

const db = createDb(authEnv.databaseUrl ?? PLACEHOLDER_DATABASE_URL);

/**
 * In production, throws when a mail isn't delivered. Better Auth logs that for the mail it sends itself
 * (verification, reset, invitation) and answers as usual; our own callers see the error.
 */
async function deliver(input: SendEmailInput) {
  const result = await sendEmail(mailer, input);
  if (!result.delivered && isProduction) {
    throw new Error(`Email not delivered (${result.reason})`);
  }
}

// Step-up codes are sent the same way.
export { deliver as deliverEmail };

/**
 * For emails a signed-in user asked for (deletion, email change). Unlike sign-up and reset,
 * refusing says nothing about whether an address has an account, so the user is told.
 */
const SIGN_IN_LIMITED_MESSAGE = "Too many sign-in attempts. Try again in 15 minutes.";

function signInEmail(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" && email.length > 0 ? email : null;
}

const ADMIN_GUARDED = new Set([
  "/admin/set-role",
  "/admin/ban-user",
  "/admin/remove-user",
  "/admin/update-user",
  "/admin/set-user-password",
]);

/**
 * The panel's guards (see app/admin/actions.ts), repeated for every in-process admin call: no
 * self-changes, no banning, removing or editing an admin, and never demoting the last unbanned
 * admin. Over HTTP these endpoints are refused before this runs (lib/admin-http.ts).
 */
async function guardAdminEndpoint(ctx: Parameters<typeof getSessionFromCtx>[0]) {
  const current = await getSessionFromCtx(ctx);
  // Not signed in or not an admin: the plugin itself answers 401/403.
  if (!current || !current.user.role?.split(",").includes("admin")) return;
  const body = ctx.body as { userId?: unknown; role?: unknown } | undefined;
  // Better Auth coerces an array or object to an ID, so anything but a string is refused here.
  const userId = body?.userId;
  if (typeof userId !== "string" || userId.length === 0) {
    throw new APIError("BAD_REQUEST", { message: "userId must be a string." });
  }
  const refuse = (message: string) => new APIError("FORBIDDEN", { message });
  if (userId === current.user.id) throw refuse("You can't change your own account here.");
  const [target] = await db
    .select({ role: userTable.role })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  if (!target?.role?.split(",").includes("admin")) return;
  if (ctx.path !== "/admin/set-role") {
    throw refuse("Admins can't be banned, removed or edited. Remove their admin role first.");
  }
  const roles = Array.isArray(body?.role) ? body.role : [body?.role];
  if (roles.includes("admin")) return;
  if ((await runtime.runPromise(countOtherAdmins(userId))) === 0) {
    throw refuse("This is the last admin. Promote someone else first.");
  }
}

/** Calls after which the caller's own impersonation sessions end. */
const ENDS_OWN_IMPERSONATIONS = new Set([
  "/change-password",
  "/revoke-sessions",
  "/revoke-other-sessions",
  ...FACTOR_REMOVED,
]);
/** Admin calls after which the target's impersonation sessions end, whatever their role now. */
const ENDS_IMPERSONATIONS = new Set([
  "/admin/ban-user",
  "/admin/remove-user",
  "/admin/revoke-user-sessions",
  "/admin/set-user-password",
]);
/** Admin calls that end them only when the target is no longer an unbanned admin. */
const MAY_END_IMPERSONATIONS = new Set(["/admin/set-role", "/admin/update-user"]);

/**
 * Better Auth ends sessions by user_id, and an impersonation session's user_id is the customer,
 * so every path that ends a user's access or credentials also ends the sessions they started as
 * someone else. The change itself has already happened, so a failure is logged and never fails
 * the request or skips what follows it (the password notice).
 */
async function endImpersonations(userId: string, onlyIfNotAdmin = false) {
  try {
    const count = await runtime.runPromise(
      onlyIfNotAdmin ? endImpersonationsUnlessAdmin(userId) : endImpersonationsBy(userId),
    );
    if (count === 0) return;
    logger.info({ event: "auth.impersonations_ended", unit: "log", user_id: userId, count });
  } catch (error) {
    logger.error({
      event: "auth.impersonations_end_failed",
      unit: "log",
      user_id: userId,
      error: errorFields(error),
    });
  }
}

/** Runs once the endpoint has succeeded. `callerId` is the user whose session made the call. */
async function endImpersonationsAfter(path: string, body: unknown, callerId: string | undefined) {
  if (ENDS_OWN_IMPERSONATIONS.has(path)) {
    if (callerId) await endImpersonations(callerId);
    return;
  }
  const userId = adminTargetId(body);
  if (userId === null) return;
  if (ENDS_IMPERSONATIONS.has(path)) await endImpersonations(userId);
  else if (MAY_END_IMPERSONATIONS.has(path)) await endImpersonations(userId, true);
}

async function limitSignedInEmail(kind: AuthEmailKind, email: string) {
  if (!(await allowAuthEmail(kind, email))) {
    throw new APIError("TOO_MANY_REQUESTS", {
      message: "We've sent this email several times in the last hour. Try again later.",
    });
  }
}

/**
 * Security notices (password changed) go out after the change has happened, so a failed send
 * is logged and never fails the request.
 */
async function notify(input: SendEmailInput, userId: string, kind: string) {
  const result = await sendEmail(mailer, input).catch(() => ({ delivered: false as const }));
  logger.info({
    event: "auth.notice_sent",
    unit: "log",
    user_id: userId,
    kind,
    delivered: result.delivered,
  });
}

/** The membership is already gone when this runs, so a failure is logged and never reported. */
async function releaseGroups(organizationId: string, userId: string) {
  try {
    await runtime.runPromise(releaseMemberGroups(organizationId, userId));
  } catch (error) {
    logger.error({
      event: "groups.release_member_failed",
      unit: "log",
      organization_id: organizationId,
      user_id: userId,
      error: errorFields(error),
    });
  }
}

/** Password reset page for "if this wasn't you" in notices. */
const recovery = () => ({ resetUrl: resetPasswordUrl() });

async function notifyPasswordChanged(user: { id: string; email: string }, kind: string) {
  await notify(
    { to: user.email, ...passwordChangedEmail(emailContext, recovery()) },
    user.id,
    kind,
  );
  logger.info({ event: "user.password_changed", unit: "log", user_id: user.id, kind });
}

/**
 * Grants the admin role to an ADMIN_EMAILS address only once it is verified;
 * granting it at sign-up would hand admin to whoever registers the address first.
 */
async function promoteIfBootstrapAdmin(user: {
  id: string;
  email: string;
  emailVerified: boolean;
}) {
  if (!isBootstrapAdmin(user, authEnv.adminEmails)) return;
  await db
    .update(userTable)
    .set({ role: "admin" })
    .where(and(eq(userTable.id, user.id), eq(userTable.emailVerified, true)));
}

/**
 * `takeOverUnverified`, which writes the admin role with the confirmation when the address is in
 * ADMIN_EMAILS.
 */
const takeOver = (input: Omit<TakeOverInput, "grantAdmin">) =>
  runtime.runPromise(
    takeOverUnverified({
      ...input,
      grantAdmin: isBootstrapAdmin(
        { email: input.email, emailVerified: true },
        authEnv.adminEmails,
      ),
    }),
  );

/**
 * Deletes the workspace through core, which queues its stored files' deletion in the same
 * transaction. Better Auth's own delete runs after this hook and finds nothing left to delete.
 */
async function deleteOwnWorkspace(organizationId: string, userId: string) {
  const plan = await planBeforeDelete(workspacePlan(organizationId));
  const exit = await runtime.runPromiseExit(deleteWorkspace(organizationId));
  if (exit._tag === "Success") {
    logger.info({
      event: "workspace.deleted",
      unit: "log",
      organization_id: organizationId,
      user_id: userId,
      counts: { receipts: exit.value.receipts, files: exit.value.files },
    });
    track({
      name: "workspace_deleted",
      userId,
      workspaceId: organizationId,
      props: { plan, receipts: exit.value.receipts },
    });
    return;
  }
  const failure = Option.getOrNull(Cause.findErrorOption(exit.cause));
  if (failure?._tag === "Conflict") {
    // Core's message is worded for admins; the subscription check says it for the owner.
    await assertNoLiveSubscription(organizationId);
    throw new APIError("BAD_REQUEST", { message: failure.message });
  }
  if (failure?._tag === "NotFound") throw new APIError("BAD_REQUEST", { message: failure.message });
  throw new Error("Could not delete the workspace", { cause: exit.cause });
}

/**
 * Before a user row goes: deletes the workspaces only they belong to (files
 * first) and refuses while they own a shared workspace with no other owner, or
 * a Pro subscription that can still charge would be orphaned.
 * Shared-workspace receipts they uploaded stay, with no uploader.
 */
export async function deleteOwnData(userId: string) {
  const exit = await runtime.runPromiseExit(prepareUserDeletion(userId));
  if (exit._tag === "Success") {
    logger.info({
      event: "user.data_deleted",
      unit: "log",
      user_id: userId,
      counts: {
        workspaces: exit.value.workspacesDeleted,
        receipts: exit.value.receipts,
        files: exit.value.files,
      },
    });
    return exit.value;
  }
  const failure = Option.getOrNull(Cause.findErrorOption(exit.cause));
  if (failure?._tag === "Conflict") {
    // Core's message is worded for admins; name the workspaces for the user instead.
    const refusal = await deletionRefusal(userId, "request a new link").catch(() => null);
    throw refusal ?? new APIError("BAD_REQUEST", { message: failure.message });
  }
  throw new Error("Could not delete the user's workspaces", { cause: exit.cause });
}

// Link lifetimes, set here so the emails quote the same numbers (Better Auth's defaults).
const VERIFY_LINK_SECONDS = 60 * 60;
const RESET_LINK_SECONDS = 60 * 60;
const INVITATION_SECONDS = 60 * 60 * 24 * 7;

/**
 * Why this user's account can't be deleted yet, as the error to answer with, or null: a shared
 * workspace only they own, or a Pro subscription that can still charge. Settings checks this
 * before offering deletion; the server checks again on every step.
 */
async function deletionRefusal(userId: string, then: string): Promise<APIError | null> {
  const { soleOwner, subscribed } = await runtime.runPromise(workspacesBlockingDeletion(userId));
  if (soleOwner.length > 0) {
    return new APIError("BAD_REQUEST", {
      code: WORKSPACE_NEEDS_OWNER,
      message: soleOwnerMessage(
        soleOwner.map((w) => w.name),
        then,
      ),
    });
  }
  if (subscribed.length > 0) {
    return new APIError("BAD_REQUEST", {
      code: WORKSPACE_HAS_SUBSCRIPTION,
      message: subscriptionMessage(subscribed.map((w) => w.name)),
    });
  }
  return null;
}

/**
 * A Google or GitHub sign-in has confirmed an address whose account here was never confirmed or
 * used: remove that account so Better Auth registers a fresh one. If it was used, or removing it
 * fails, it stays as it was and the sign-in is refused as `account_not_linked`.
 */
export async function replaceUnusedUnverified(email: string): Promise<void> {
  try {
    const result = await runtime.runPromise(deleteUnusedUnverified(email));
    if (!result) return;
    logger.info({
      event: result.deleted ? "auth.unverified_account_replaced" : "auth.unverified_account_kept",
      unit: "log",
      user_id: result.userId,
    });
  } catch (error) {
    logger.error({
      event: "auth.unverified_account_replace_failed",
      unit: "log",
      error: errorFields(error),
    });
  }
}

/** Whether this OAuth callback connects a provider from Settings; false outside a callback. */
const connectingProvider = async () => Boolean((await getOAuthState().catch(() => null))?.link);

/** Whether this OAuth callback returns to /change-email, which needs an account that exists. */
const changingEmail = async () =>
  safeRedirect((await getOAuthState().catch(() => null))?.callbackURL) === CHANGE_EMAIL_PAGE;

export const auth = betterAuth({
  appName: SITE_NAME,
  baseURL: authEnv.betterAuthUrl,
  // With BETTER_AUTH_SECRETS set, `secret` is only the legacy key for payloads sealed before it.
  secret: authEnv.betterAuthSecret ?? (authEnv.betterAuthSecrets ? undefined : PLACEHOLDER_SECRET),
  secrets: authEnv.betterAuthSecrets,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  trustedOrigins: authEnv.trustedOrigins,
  disabledPaths: PROVIDER_TOKEN_PATHS,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    password: { hash: hashPassword, verify: verifyPassword },
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
    requireEmailVerification,
    sendResetPassword: async ({ user, url }, request) => {
      const ip = request ? clientIp(request) : null;
      if (!(await allowRequestedEmail("password-reset", user.email, ip))) return;
      if (!(await isStillEmailOf(user))) return;
      await deliver({
        to: user.email,
        ...passwordResetEmail(emailContext, {
          url,
          expiresInSeconds: RESET_LINK_SECONDS,
        }),
      });
    },
    // Changes through Settings are noticed by the after hook below.
    onPasswordReset: async ({ user }) => {
      // First, because it never throws and what follows can.
      await forgetDeviceTrust(user.id);
      await clearSignInAttempts(user.email);
      await endImpersonations(user.id);
      // A reset proves the inbox as a confirmation link does, so it confirms a never-confirmed
      // account the same way; it is that account's first password, so no change notice.
      if (requireEmailVerification && !user.emailVerified) {
        const confirmed = await takeOver({
          userId: user.id,
          email: user.email,
          password: "keep",
        });
        if (confirmed) {
          logger.info({
            event: "auth.signup_claimed",
            unit: "log",
            user_id: user.id,
            kind: "reset",
          });
          await queueWelcomeEmail(user.id);
          return;
        }
      }
      await notifyPasswordChanged(user, "reset");
    },
    // The body of a repeat sign-up's answer, with what our create hook and the admin plugin set.
    customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
      ...coreFields,
      ...emailSignUpFields(coreFields),
      role: "user",
      ...additionalFields,
      id,
    }),
    // Better Auth answers a repeat sign-up like a new one and sends nothing; the inbox gets the
    // link again (unconfirmed) or a note that the account exists (confirmed), under the hourly caps.
    onExistingUserSignUp: async ({ user }, request) => {
      const callbackURL = await signUpCallbackURL(request);
      if (!user.emailVerified) {
        await verificationSend.run(
          { suppressed: false, ip: request ? clientIp(request) : null },
          async () => auth.api.sendVerificationEmail({ body: { email: user.email, callbackURL } }),
        );
        return;
      }
      if (!(await allowAuthEmail("account-exists", user.email))) return;
      await deliver({
        to: user.email,
        ...accountExistsEmail(emailContext, {
          url: new URL(accountExistsPath(callbackURL), authEnv.betterAuthUrl).toString(),
        }),
      });
    },
  },
  emailVerification: {
    // Dev logs the link; in production a send without a mailer throws, so only send when required.
    sendOnSignUp: requireEmailVerification || !isProduction,
    sendOnSignIn: requireEmailVerification,
    autoSignInAfterVerification: true,
    expiresIn: VERIFY_LINK_SECONDS,
    sendVerificationEmail: async ({ user, url, token }, request) => {
      const report = verificationSend.getStore();
      const ip = request ? clientIp(request) : (report?.ip ?? null);
      if (!(await allowRequestedEmail("verification", user.email, ip))) {
        if (report) report.suppressed = true;
        return;
      }
      const content = isEmailChangeToken(token) ? verificationEmail : signUpConfirmationEmail;
      await deliver({
        to: user.email,
        ...content(emailContext, {
          url: confirmationLinkUrl(url),
          expiresInSeconds: VERIFY_LINK_SECONDS,
        }),
      });
      if (report) report.sent = true;
    },
    beforeEmailVerification: async (user, request): Promise<void> =>
      verificationGate(user, request, {
        key: (await auth.$context).secretConfig,
        required: requireEmailVerification,
        hash: hashPassword,
        takeOver,
      }),
    afterEmailVerification: async (user, request) => {
      // Verifying a changed address is not a new account. Nor is it a bootstrap: the account,
      // with its password and factors, was set up by whoever asked to move it to this address.
      const link = confirmedLink(request);
      if (link === "email-change") return;
      // Only a link known to be a sign-up's grants the role; `takeOver` already has where required.
      if (link === "sign-up" && !requireEmailVerification) {
        await promoteIfBootstrapAdmin({ ...user, emailVerified: true });
      }
      await queueWelcomeEmail(user.id);
    },
  },
  socialProviders: socialProviderOptions(authEnv, {
    required: requireEmailVerification,
    connecting: connectingProvider,
    existingOnly: changingEmail,
    findLink: (providerId, accountId) =>
      runtime.runPromise(findProviderLink(providerId, accountId)),
    replaceUnverified: replaceUnusedUnverified,
  }),
  rateLimit: {
    enabled: true,
    // Memory storage resets per serverless instance; the database keeps
    // limits consistent across instances.
    storage: "database",
    customRules: authRateLimitRules,
  },
  // Reset and verification tokens are stored as hashes: a database read alone can't use them.
  verification: { storeIdentifier: verificationIdentifiers },
  // Provider tokens are dropped by the account hooks below; sealing stays on in case a Better Auth
  // upgrade writes one through a path the hooks don't see.
  account: { encryptOAuthTokens: true, updateAccountOnSignIn: false, accountLinking },
  session: {
    expiresIn: SESSION_SECONDS,
    updateAge: SESSION_RENEW_AFTER_SECONDS,
    // Only a POST to /get-session renews a session (components/renew-session.tsx). Reads in a page
    // render would move the row on without being able to set the cookie.
    deferSessionRefresh: true,
    // Off: our step-up (hooks.before) is the freshness control. Better Auth's check would refuse
    // a passkey registration that already passed step-up in an older session; unlink-account,
    // its only other guarded write, needs step-up instead.
    freshAge: 0,
    // Off: with the cache on, a revoked or banned session keeps working on
    // /api/auth/* for its maxAge (see GHSA-fvxx). App reads skip it anyway.
    cookieCache: { enabled: false },
    additionalFields: authMethodSessionField,
  },
  advanced: {
    ipAddress: authEnv.ipAddress,
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Deletes on a single GET; our confirm page posts the token to /delete-user instead.
      if (ctx.path === "/delete-user/callback") throw new APIError("NOT_FOUND");
      refuseAdminWriteOverHttp(ctx);
      // First, so nothing below (a sent email, a counted attempt) happens without a passed check.
      // New early-return branches go below it.
      const passed = await stepUpGate(ctx);
      if (ctx.path === "/verify-email") {
        await holdEmailChangeLink(ctx);
        return ownReturnPage(ctx);
      }
      if (ctx.path === "/sign-up/email") {
        await refuseThrowawayEmail(signInEmail(ctx.body), "sign-up");
      }
      if (ctx.path === "/sign-up/email" || ctx.path === "/send-verification-email") {
        return ownReturnPage(ctx);
      }
      if (ctx.path === "/request-password-reset" || ctx.path === "/reset-password/:token") {
        return ownResetPage(ctx);
      }
      if (ctx.path === "/sign-in/email") {
        // Counted here, atomically, before the password check; a correct sign-in clears it in `after`.
        const email = signInEmail(ctx.body);
        if (email && !(await allowSignInAttempt(email))) {
          throw new APIError("TOO_MANY_REQUESTS", { message: SIGN_IN_LIMITED_MESSAGE });
        }
        return;
      }
      if (ctx.path === "/unlink-account") {
        await guardUnlink(ctx);
        return;
      }
      if (
        ctx.path === "/passkey/generate-register-options" ||
        ctx.path === "/passkey/update-passkey"
      ) {
        guardPasskeyName(ctx);
        return;
      }
      if (ctx.path === "/passkey/delete-passkey") {
        await guardPasskeyDelete(ctx);
        return rememberRemovedPasskey(ctx);
      }
      if (ADMIN_GUARDED.has(ctx.path)) {
        await guardAdminEndpoint(ctx);
        return;
      }
      if (ctx.path === "/change-password") {
        // Per user, on top of the per-IP rule: a stolen session can't grind the current password.
        const current = await getSessionFromCtx(ctx);
        if (current && !(await allowPasswordChange(current.user.id))) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "Too many password changes. Try again later.",
          });
        }
        return;
      }
      if (ctx.path === "/delete-user" && hasDeleteToken(ctx.body)) {
        // The confirm page posts only the token. Better Auth checks a password before the token,
        // so a made-up token with a password would answer whether the password is right.
        if ((ctx.body as { password?: unknown }).password !== undefined) {
          throw new APIError("BAD_REQUEST");
        }
        // Better Auth spends the token before beforeDelete can refuse; check first so it survives.
        const current = await getSessionFromCtx(ctx);
        if (!current) return;
        refuseImpersonation(current);
        const refusal = await deletionRefusal(current.user.id, "open this link again");
        if (refusal) throw refusal;
        return;
      }
      if (ctx.path === "/organization/invite-member") {
        const current = await getSessionFromCtx(ctx);
        if (!current) return;
        await limitInvitations(
          current.user.id,
          (ctx.body as { email?: unknown } | undefined)?.email,
        );
        await assertInviteRoom(current, ctx.body);
        // Without Better Auth's flag a resend is a normal invite: the same checks, a new link, and
        // whoever sends it now as the inviter.
        return { context: { body: { ...ctx.body, resend: false } } };
      }
      if (ctx.path === "/organization/leave") {
        // Better Auth's leave route runs no organization hook.
        const current = await getSessionFromCtx(ctx);
        const organizationId = (ctx.body as { organizationId?: unknown } | undefined)
          ?.organizationId;
        if (current && typeof organizationId === "string") {
          await assertBuyerStays(organizationId, current.user.id, current.user.name, "leave");
          await assertOwnerStays(organizationId, current.user.id, "leave");
        }
        return;
      }
      if (passed !== "account.change_email" && passed !== "account.delete") return;
      const current = await getSessionFromCtx(ctx);
      if (!current) return;
      // Counts attempts, not sends: Better Auth sends nothing when the new address is taken,
      // so capping only real sends would answer 429 for a free address and 200 for a taken one.
      if (passed === "account.change_email") {
        if (requireEmailVerification && !current.user.emailVerified) {
          throw new APIError("FORBIDDEN", {
            code: "CONFIRM_EMAIL_FIRST",
            message: "Confirm your current email address first, then change it.",
          });
        }
        const { newEmail } = (ctx.body ?? {}) as { newEmail?: unknown };
        await refuseThrowawayEmail(newEmail, "email-change");
        await limitSignedInEmail("change-email", current.user.email);
        return;
      }
      // Here, not in sendDeleteAccountVerification: Better Auth 1.7.18 logs and drops errors
      // thrown there, so the user would be told "check your email" for nothing.
      const refusal = await deletionRefusal(current.user.id, "try again");
      if (refusal) throw refusal;
      await limitSignedInEmail("delete-account", current.user.email);
    }),
    after: createAuthMiddleware(async (ctx) => {
      await proveSignUpBrowser(db, ctx, { required: requireEmailVerification, hash: hashPassword });
      await forgetFactorProofsAfter(ctx);
      await signOutOthersAfter(ctx);
      await forgetTrustAfter(ctx);
      await factorChangedAfter(ctx, deliver);
      await replaceSessionOnSignIn(ctx);
      hideSessionTokens(ctx);
      await rememberDeviceAccount(ctx);
      markVisitsLinked(ctx);
      if (ctx.path === "/sign-in/email") {
        // Only a successful sign-in (the real password) resets the count.
        const email = signInEmail(ctx.body);
        if (email && !isAPIError(ctx.context.returned)) {
          await clearSignInAttempts(email);
          await upgradePasswordHash(db, email, (ctx.body as { password?: unknown }).password);
        }
        return;
      }
      const returned = ctx.context.returned as
        { user?: { id: string; email: string }; message?: string } | undefined;
      if (!returned || isAPIError(returned)) return;
      // The endpoint's middleware left the caller here; their session row may be gone by now.
      await endImpersonationsAfter(ctx.path, ctx.body, ctx.context.session?.user.id);
      if (ctx.path === "/organization/leave") {
        const left = returned as { organizationId?: string; userId?: string };
        if (left.organizationId && left.userId) {
          logger.info({
            event: "workspace.left",
            unit: "log",
            organization_id: left.organizationId,
            user_id: left.userId,
          });
          await releaseGroups(left.organizationId, left.userId);
        }
        return;
      }
      if (ctx.path === "/delete-user" && returned.message === "User deleted") {
        // The token path deletes inside a nested call whose cookie changes never reach the
        // response, so the browser would keep a dead session cookie.
        deleteSessionCookie(ctx);
        return;
      }
      if (ctx.path !== "/change-password" && ctx.path !== "/admin/set-user-password") return;
      if (ctx.path === "/change-password") {
        if (returned.user) await notifyPasswordChanged(returned.user, "change");
        return;
      }
      const userId = adminTargetId(ctx.body);
      if (!userId) return;
      const [target] = await db
        .select({ id: userTable.id, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, userId))
        .limit(1);
      if (target) await notifyPasswordChanged(target, "admin");
    }),
  },
  user: {
    deleteUser: {
      enabled: true,
      // With this set, /delete-user only emails a link; the account goes when that link's token
      // is posted back (single use, consumed before beforeDelete runs).
      deleteTokenExpiresIn: DELETE_TOKEN_SECONDS,
      // The sole-owner check and the per-address cap run in hooks.before.
      sendDeleteAccountVerification: async ({ user, url, token }) => {
        if (!(await isStillEmailOf(user))) return;
        await deliver({
          to: user.email,
          ...deleteAccountEmail(emailContext, {
            url: deleteConfirmUrl(url, token),
            expiresInSeconds: DELETE_TOKEN_SECONDS,
            ...recovery(),
          }),
        });
        logger.info({ event: "user.delete_requested", unit: "log", user_id: user.id });
      },
      beforeDelete: async (user) => {
        const plan = await planBeforeDelete(accountPlan(user.id));
        const { receipts } = await deleteOwnData(user.id);
        noteLeaver(user, { plan, receipts });
      },
      afterDelete: async (user) => {
        await endImpersonations(user.id);
        logger.info({ event: "user.deleted", unit: "log", user_id: user.id });
        trackAccountDeleted(user);
      },
    },
    changeEmail: {
      enabled: true,
      // A verified user's current address approves first; Better Auth then sends the usual
      // verification email to the new one, and only that link changes the address. Both wait on
      // /change-email for the account to be signed in and press the button.
      // The per-address cap runs in hooks.before, for every attempt.
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await deliver({
          to: user.email,
          // Better Auth's approval link is signed with the verification lifetime.
          ...emailChangeEmail(emailContext, {
            currentEmail: user.email,
            newEmail,
            url,
            expiresInSeconds: VERIFY_LINK_SECONDS,
            ...recovery(),
          }),
        });
        logger.info({ event: "user.email_change_requested", unit: "log", user_id: user.id });
      },
    },
    additionalFields: {
      plan: {
        type: "string",
        required: false,
        defaultValue: "free",
        input: false, // never accepted from the client
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) =>
          ctx?.path === "/sign-up/email" ? { data: emailSignUpFields(user) } : nameOnCreate(user),
        after: async (user, ctx) => {
          // Personal workspace + owner membership, in one transaction.
          await runtime.runPromise(ensurePersonalWorkspace(user));
          // OAuth sign-ups can arrive already verified.
          await promoteIfBootstrapAdmin(user);
          // Verified at creation (Google, GitHub) or nothing to verify: welcome now. Email sign-ups
          // that must verify are welcomed from afterEmailVerification.
          if (welcomeAtCreation(user, requireEmailVerification)) await queueWelcomeEmail(user.id);
          if (ctx?.path === "/sign-up/email" && wantsProductUpdates(ctx.body)) {
            await requestProductUpdates(user.email);
          }
          // The method comes from the endpoint Better Auth ran, never from the request body.
          const provider = (ctx?.params as { id?: unknown } | undefined)?.id;
          const headers = ctx?.headers ?? ctx?.request?.headers;
          // First, so PostHog has the country when `signed_up` arrives.
          if (headers) noteCaller({ userId: user.id }, headers);
          const counts = await countSignUp(user.id, ctx);
          const visitor = signUpVisitor(ctx);
          track({
            name: "signed_up",
            userId: user.id,
            visitorId: visitor?.visitorId,
            props: {
              method: signUpMethod(ctx?.path, typeof provider === "string" ? provider : undefined),
              standalone: standaloneFromCookies(headers?.get("cookie")),
              entry: signUpEntryFor(
                ctx?.path,
                ctx?.body,
                // Throws outside a request (a user created straight through the adapter).
                await getOAuthState().catch(() => null),
              ),
              ...counts,
              $device_id: visitor?.deviceId,
            },
          });
        },
      },
      update: {
        before: async (data, ctx) => {
          await noteEmailChange(data, ctx);
          const cleaned = nameOnUpdate(data);
          if (cleaned === null) throw new APIError("BAD_REQUEST", { message: "Enter your name." });
          return cleaned;
        },
        after: async (user, ctx) => {
          await forgetEmailProofsOnChange(user, ctx);
          await queueBillingEmailOnChange(user, ctx);
          await twoFactorUserUpdated(deliver)(user, ctx);
        },
      },
    },
    account: {
      create: {
        before: async (data) => withoutProviderTokens(data),
        after: accountCreated(deliver),
      },
      update: { before: async (data) => withoutProviderTokens(data) },
      delete: { after: accountDeleted(deliver) },
    },
    session: {
      update: {
        // get-session slides expiresAt on refresh unless the browser sends dont_remember; an
        // impersonation session never outlives its first hour. get-session puts the row being
        // refreshed on ctx.context.session before it writes.
        before: async (data, ctx) => {
          const current = ctx?.context.session?.session as
            { impersonatedBy?: string | null; createdAt: Date; expiresAt: Date } | undefined;
          if (!data.expiresAt || !current?.impersonatedBy) return;
          return { data: { ...data, expiresAt: impersonationEndsAt(current) } };
        },
      },
      create: {
        before: async (session, ctx) => {
          await refuseVerifyEmailSignInWithFactor(db, session.userId, ctx);
          // Default the active organization to the user's personal workspace
          // (their first membership) so org-scoped APIs work immediately.
          const [membership] = await db
            .select({ organizationId: member.organizationId })
            .from(member)
            .where(eq(member.userId, session.userId))
            .limit(1);
          return {
            data: {
              ...session,
              activeOrganizationId: membership?.organizationId ?? null,
              authMethod: authMethodOf(session as { authMethod?: string | null }, ctx),
            },
          };
        },
      },
    },
  },
  plugins: [
    organizationPlugin({
      allowUserToCreateOrganization: true,
      creatorRole: "owner",
      // 7-day invitations. Cancel any older pending invite when re-inviting the
      // same email so a workspace never accumulates duplicate invitations.
      invitationExpiresIn: INVITATION_SECONDS,
      cancelPendingInvitationsOnReInvite: true,
      requireEmailVerificationOnInvitation: true,
      sendInvitationEmail: async ({ email, invitation, organization, inviter }) => {
        const acceptUrl = `${authEnv.betterAuthUrl}/accept-invitation/${invitation.id}`;
        await deliver({
          to: email,
          ...invitationEmail(emailContext, {
            organizationName: organization.name,
            inviterEmail: inviter.user.email,
            url: acceptUrl,
            expiresInSeconds: INVITATION_SECONDS,
          }),
        });
      },
      organizationHooks: {
        beforeCreateOrganization: async ({ organization, user }) => {
          await assertCanCreateWorkspace(user.id);
          return validateWorkspaceName(organization, { required: true });
        },
        beforeUpdateOrganization: ({ organization }) =>
          validateWorkspaceName(organization, { required: false }),
        afterUpdateOrganization: async ({ organization, user }) => {
          logger.info({
            event: "workspace.updated",
            unit: "log",
            organization_id: organization?.id,
            user_id: user.id,
          });
        },
        beforeCreateInvitation: async ({ invitation }) => {
          assertWorkspaceRole(invitation.role);
          await assertMemberRoom(invitation.organizationId, {
            kind: "invite",
            email: invitation.email,
          });
        },
        // Accepting copies the stored role to a member row without beforeAddMember,
        // so invitations stored before this check are re-checked here. The member
        // limit is re-checked too: the plan may have changed since the invite.
        beforeAcceptInvitation: async ({ invitation }) => {
          assertWorkspaceRole(invitation.role);
          await assertInviterCanInvite(invitation);
          await assertMemberRoom(invitation.organizationId, { kind: "accept" });
        },
        beforeAddMember: async ({ member }) => assertWorkspaceRole(member.role),
        beforeUpdateMemberRole: async ({ newRole, member, user, organization }) => {
          assertWorkspaceRole(newRole);
          if (newRole !== "owner") {
            await assertBuyerStays(organization.id, member.userId, user.name, "demote");
            await assertOwnerStays(organization.id, member.userId, "demote");
          }
        },
        beforeRemoveMember: async ({ member, user, organization }) => {
          await assertBuyerStays(organization.id, member.userId, user.name, "remove");
          await assertOwnerStays(organization.id, member.userId, "remove");
        },
        // Workspace owners remove members through Better Auth, not the admin path.
        afterRemoveMember: ({ member: removed, organization }) =>
          releaseGroups(organization.id, removed.userId),
        beforeDeleteOrganization: async ({ organization, user }) => {
          await assertNoLiveSubscription(organization.id);
          await deleteOwnWorkspace(organization.id, user.id);
        },
      },
      // The ownership cap (Free 1, Pro 2) is checked in beforeCreateOrganization,
      // which can say why; Better Auth's own limit check runs first with a generic
      // message, so it is left unlimited here.
      organizationLimit: async () => false,
    }),
    admin({
      defaultRole: "user",
      // The same list the admin second-factor gate checks (hasAdminRole).
      adminRoles: [...ADMIN_ROLES],
      impersonationSessionDuration: IMPERSONATION_SECONDS,
    }),
    twoFactorPlugin(),
    passkeyPlugin(authEnv.betterAuthUrl),
    // Reads the token from `x-captcha-response` and the client IP from advanced.ipAddress. A
    // missing token is a 400, a rejected one a 403, and a siteverify failure or timeout (10 s) a
    // 500: all fail closed.
    ...(turnstileEnv
      ? [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: turnstileEnv.secretKey,
            endpoints: [...CAPTCHA_ENDPOINTS],
            allowedHostnames: turnstileEnv.allowedHostnames,
          }),
        ]
      : []),
    // Keep nextCookies last so it can pick up Set-Cookie from server actions.
    nextCookies(),
  ],
});

/** `needsRefresh` comes with `deferSessionRefresh`; Better Auth's own type leaves it out. */
export type Session = typeof auth.$Infer.Session & { needsRefresh?: boolean };
export type SessionUser = typeof auth.$Infer.Session.user;
