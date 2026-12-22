import "server-only";
import type { GenericEndpointContext } from "better-auth";
import { eq, passkey, user, type DbClient } from "@receipt-ocr/db";
import { logger } from "./log";
import { safeRedirect } from "./redirect";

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
