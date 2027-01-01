import "server-only";
import {
  canRemoveAccount,
  canRemovePasskey,
  isSocialProvider,
  loadSignInMethods,
  PROVIDER_LABELS,
  SOCIAL_PROVIDERS,
  type SocialProviderId,
} from "@receipt-ocr/core";
import {
  passwordSetEmail,
  signInConnectedEmail,
  signInDisconnectedEmail,
  type SendEmailInput,
} from "@receipt-ocr/email";
import { APIError, getSessionFromCtx } from "better-auth/api";
import { authEnv, emailContext, resetPasswordUrl } from "./env";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";

/**
 * Sign-in methods wiring for Better Auth: the last-method guard on /unlink-account and the
 * notices when Google or GitHub is connected or disconnected. Kept out of auth.ts like
 * auth-two-factor.ts.
 */

type HookContext = Parameters<typeof getSessionFromCtx>[0] & { path: string; body?: unknown };
type Deliver = (input: SendEmailInput) => Promise<void>;

export const LAST_SIGN_IN_METHOD = "LAST_SIGN_IN_METHOD";
export const LAST_SIGN_IN_METHOD_MESSAGE = "Set a password or add a passkey first.";

/** Google and GitHub, as far as this deployment has them configured. */
export const configuredProviders = (): SocialProviderId[] =>
  SOCIAL_PROVIDERS.filter((id) => Boolean(authEnv[id]));

/**
 * Google or GitHub is connected only from Settings → Security, by a signed-in user
 * (/link-social). A sign-in with a provider whose address matches an existing account is refused
 * (`?error=account_not_linked`) instead of linked, so an existing account is only entered by its
 * own sign-in methods. The provider must still report the same address, verified
 * (no trusted providers), so a stolen session can't attach the thief's Google or GitHub.
 * Unlinking everything is allowed here only because `guardUnlink` counts passkeys, which Better
 * Auth's own last-account check ignores.
 */
export const accountLinking = {
  enabled: true,
  disableImplicitLinking: true,
  allowDifferentEmails: false,
  trustedProviders: [] as SocialProviderId[],
  allowUnlinkingAll: true,
};

export const PROVIDER_EMAIL_NOT_VERIFIED = "email_not_verified";
/** A provider account nobody here uses, on a sign-in that must not create an account. */
export const PROVIDER_ACCOUNT_UNKNOWN = "provider_account_unknown";

type ProviderInfo = {
  email?: string | null;
  emailVerified: boolean;
  providerAccountId?: string;
};

interface ProviderDeps {
  required: boolean;
  /** Whether this callback connects a provider from Settings instead of signing in. */
  connecting: () => Promise<boolean>;
  /** Whether this sign-in may only enter an account that exists, whatever `required` is. */
  existingOnly: () => Promise<boolean>;
  /** The confirmed state of the user this provider account is linked to, or null. */
  findLink: (
    providerId: SocialProviderId,
    accountId: string,
  ) => Promise<{ emailVerified: boolean } | null>;
  replaceUnverified: (email: string) => Promise<void>;
}

/**
 * Better Auth's `socialProviders`. While confirmation is required, a sign-in:
 *
 * - goes ahead when the provider account is already linked to a confirmed user, whatever the
 *   provider says about its address: `requireEmailVerification` reads our user, not the profile;
 * - is refused when the provider reports the address as unconfirmed, before anything is looked up
 *   by address, so nothing is created, no email is sent, and the answer is the same whether or
 *   not the address has an account here;
 * - with a confirmed address, replaces an unconfirmed account nobody has used
 *   (`replaceUnverified`), so Better Auth registers a fresh, confirmed one instead of refusing.
 *
 * A sign-in on the way to finishing an email change never creates an account: it would take the new
 * address. One whose provider account isn't linked here is refused before anything else.
 *
 * Connecting from Settings is left to Better Auth's own checks and never replaces an account.
 *
 * `getAccountFields` is the hook Better Auth runs after reading the profile and before matching
 * it. It isn't given the provider's account id, so `mapProfileToUser` passes the id along; Better
 * Auth stores only declared user fields, so it goes no further.
 */
export function socialProviderOptions(
  providers: Partial<Record<SocialProviderId, { clientId: string; clientSecret: string }>>,
  deps: ProviderDeps,
) {
  const mapProfileToUser = (profile: { id?: unknown; sub?: unknown }) => ({
    providerAccountId: String(profile.sub ?? profile.id),
  });
  const accountFieldsFor =
    (id: SocialProviderId) => async (_tokens: unknown, info: ProviderInfo) => {
      if (await deps.connecting()) return undefined;
      const existingOnly = await deps.existingOnly();
      if (!deps.required && !existingOnly) return undefined;
      const link = info.providerAccountId ? await deps.findLink(id, info.providerAccountId) : null;
      if (existingOnly && !link) {
        throw new APIError("FORBIDDEN", {
          code: PROVIDER_ACCOUNT_UNKNOWN,
          message: "This sign-in is not connected to an account.",
        });
      }
      if (!deps.required) return undefined;
      if (link?.emailVerified) return undefined;
      if (info.emailVerified !== true) {
        throw new APIError("FORBIDDEN", {
          code: PROVIDER_EMAIL_NOT_VERIFIED,
          message: "The provider has not confirmed this email address.",
        });
      }
      if (!link && info.email) await deps.replaceUnverified(info.email.trim().toLowerCase());
      return undefined;
    };
  return Object.fromEntries(
    SOCIAL_PROVIDERS.flatMap((id) => {
      const credentials = providers[id];
      return credentials
        ? [
            [
              id,
              {
                ...credentials,
                requireEmailVerification: deps.required,
                mapProfileToUser,
                getAccountFields: accountFieldsFor(id),
              },
            ],
          ]
        : [];
    }),
  ) as Partial<
    Record<
      SocialProviderId,
      {
        clientId: string;
        clientSecret: string;
        requireEmailVerification: boolean;
        mapProfileToUser: typeof mapProfileToUser;
        getAccountFields: ReturnType<typeof accountFieldsFor>;
      }
    >
  >;
}

/** In `hooks.before` for /unlink-account, after the step-up gate: never remove the last way in. */
export async function guardUnlink(ctx: HookContext) {
  const accountId = (ctx.body as { accountId?: unknown } | undefined)?.accountId;
  if (typeof accountId !== "string") return;
  const current = await getSessionFromCtx(ctx);
  if (!current) return;
  const methods = await runtime.runPromise(loadSignInMethods(current.user.id));
  if (!methods || canRemoveAccount(methods, accountId, configuredProviders())) return;
  logger.info({
    event: "auth.account_unlink_refused",
    unit: "log",
    user_id: current.user.id,
    outcome: "last_method",
  });
  throw new APIError("BAD_REQUEST", {
    code: LAST_SIGN_IN_METHOD,
    message: LAST_SIGN_IN_METHOD_MESSAGE,
  });
}

/** In `hooks.before` for /passkey/delete-passkey, after the step-up gate: keep the last way in. */
export async function guardPasskeyDelete(ctx: HookContext) {
  const current = await getSessionFromCtx(ctx);
  if (!current) return;
  const methods = await runtime.runPromise(loadSignInMethods(current.user.id));
  if (!methods || canRemovePasskey(methods, configuredProviders())) return;
  logger.info({
    event: "auth.passkey_delete_refused",
    unit: "log",
    user_id: current.user.id,
    outcome: "last_method",
  });
  throw new APIError("BAD_REQUEST", {
    code: LAST_SIGN_IN_METHOD,
    message: LAST_SIGN_IN_METHOD_MESSAGE,
  });
}

/** Sends a notice without ever failing the change it reports. */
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

const PROVIDER_TOKEN_FIELDS = [
  "accessToken",
  "refreshToken",
  "idToken",
  "accessTokenExpiresAt",
  "refreshTokenExpiresAt",
] as const;

/**
 * For `databaseHooks.account.{create,update}.before`: Google and GitHub tokens are never stored.
 * Sign-in, linking and unlinking match on the provider's account id; nothing reads the tokens.
 */
export function withoutProviderTokens(data: Record<string, unknown>) {
  return {
    data: Object.fromEntries(
      PROVIDER_TOKEN_FIELDS.filter((field) => field in data).map((field) => [field, null]),
    ),
  };
}

/** Better Auth endpoints that hand out provider tokens; answered 404 through `disabledPaths`. */
export const PROVIDER_TOKEN_PATHS = ["/get-access-token", "/refresh-token", "/account-info"];

type AccountRow = { userId: string; providerId: string };

/**
 * For `databaseHooks.account.create.after`. A provider account added to a user who already had
 * one is a link from Settings; a user's first account is their sign-up and gets no notice.
 */
export const accountCreated = (deliver: Deliver) => async (account: AccountRow) => {
  if (!isSocialProvider(account.providerId)) return;
  const methods = await runtime.runPromise(loadSignInMethods(account.userId));
  if (!methods || methods.accounts.length < 2) return;
  logger.info({
    event: "auth.account_linked",
    unit: "log",
    user_id: account.userId,
    kind: account.providerId,
  });
  await notify(
    deliver,
    {
      to: methods.email,
      ...signInConnectedEmail(emailContext, {
        resetUrl: resetPasswordUrl(),
        provider: PROVIDER_LABELS[account.providerId],
      }),
    },
    "sign_in_connected",
  );
};

/** For `databaseHooks.account.delete.after`: only a user's own unlink, not an account deletion. */
export const accountDeleted =
  (deliver: Deliver) => async (account: AccountRow, ctx: { path?: string } | null) => {
    if (ctx?.path !== "/unlink-account") return;
    logger.info({
      event: "auth.account_unlinked",
      unit: "log",
      user_id: account.userId,
      kind: account.providerId,
    });
    if (!isSocialProvider(account.providerId)) return;
    const methods = await runtime.runPromise(loadSignInMethods(account.userId));
    if (!methods) return;
    await notify(
      deliver,
      {
        to: methods.email,
        ...signInDisconnectedEmail(emailContext, {
          resetUrl: resetPasswordUrl(),
          provider: PROVIDER_LABELS[account.providerId],
        }),
      },
      "sign_in_disconnected",
    );
  };

/** After Settings → Security set a first password on a Google/GitHub-only account. */
export async function passwordSet(deliver: Deliver, user: { id: string; email: string }) {
  logger.info({ event: "user.password_changed", unit: "log", user_id: user.id, kind: "set" });
  await notify(
    deliver,
    { to: user.email, ...passwordSetEmail(emailContext, { resetUrl: resetPasswordUrl() }) },
    "password_set",
  );
}
