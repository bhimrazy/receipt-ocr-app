"use server";

import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { signInAfterVerification } from "@/lib/auth-verify-email";
import { confirmationPage } from "@/lib/confirmation-return";
import { inspectConfirmationLink, type ConfirmationLink } from "@/lib/confirm-email";
import { cleanDisplayName, DISPLAY_NAME_MAX } from "@/lib/display-name";
import { allowPasswordChoice } from "@/lib/email-limits";
import { errorFields, logger } from "@/lib/log";
import { confirmClaim, type ConfirmClaim } from "@/lib/signup-proof";

export type ChoosePasswordResult =
  | { ok: true; redirectTo: string }
  | { ok: false; error: string }
  | { ok: false; link: Exclude<ConfirmationLink["state"], "pending"> };

const TOO_SHORT = "Use at least 8 characters for your password.";
const TOO_LONG = "Use 128 characters or fewer for your password.";
const TOO_MANY = "Too many attempts. Try again in 15 minutes.";

/** The stored name may be a stranger's; start from the address instead (changeable in Settings). */
const nameFromEmail = (email: string) =>
  cleanDisplayName(email.split("@")[0] ?? "").slice(0, DISPLAY_NAME_MAX) || "ReceiptOCR user";

/**
 * Screen 4 of /confirm-email: the inbox owner opened the link in a browser without their sign-up
 * and chose a password. The account is handed over only through `verifyEmail` with the claim
 * set, and only `claim.tookOver` says it happened.
 */
export async function choosePasswordAction(input: {
  token: string;
  password: string;
  callbackURL?: string;
}): Promise<ChoosePasswordResult> {
  const password = typeof input?.password === "string" ? input.password : "";
  if (password.length < 8) return { ok: false, error: TOO_SHORT };
  if (password.length > 128) return { ok: false, error: TOO_LONG };
  const link = await inspectConfirmationLink(input?.token);
  if (link.state !== "pending") return { ok: false, link: link.state };
  if (!(await allowPasswordChoice(link.email))) return { ok: false, error: TOO_MANY };

  const claim: ConfirmClaim = { password, name: nameFromEmail(link.email), tookOver: false };
  try {
    await confirmClaim.run(claim, async () =>
      auth.api.verifyEmail({ query: { token: input.token }, headers: await headers() }),
    );
  } catch (error) {
    // Confirmed, but Better Auth didn't sign in (an account that needs its second factor).
    if (claim.tookOver) return { ok: true, redirectTo: signInAfterVerification(input.callbackURL) };
    if (!isAPIError(error)) {
      logger.error({ event: "auth.confirm_email_failed", unit: "log", error: errorFields(error) });
      return { ok: false, error: "Something went wrong. Try again." };
    }
  }
  if (!claim.tookOver) {
    const now = await inspectConfirmationLink(input.token);
    return { ok: false, link: now.state === "pending" ? "broken" : now.state };
  }
  return { ok: true, redirectTo: confirmationPage(input.callbackURL) };
}
