"use server";

import { isAPIError } from "better-auth/api";
import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { inspectEmailChange, type EmailChangeView } from "@/lib/change-email";
import {
  applyingEmailChange,
  EMAIL_CHANGE_COOKIE,
  emailChangeCookieOptions,
} from "@/lib/email-change-link";
import { verificationSend } from "@/lib/email-limits";
import { clientIp } from "@/lib/http";
import { errorFields, logger } from "@/lib/log";
import { READ_ONLY_MESSAGE } from "@/lib/read-only";
import { CHANGE_EMAIL_SIGN_IN } from "@/lib/redirect";
import { getSession } from "@/lib/session";

export type ChangeEmailResult =
  | { ok: true; redirectTo: string }
  /** The session ended while the page was open. */
  | { ok: false; signIn: string }
  | { ok: false; error: string }
  /** The link can't do what the page offered any more: what to show instead. */
  | { ok: false; link: EmailChangeView };

/** `__Host-` cookies are only cleared by a cookie with the same attributes. */
async function dropLink() {
  (await cookies()).set(EMAIL_CHANGE_COOKIE, "", { ...emailChangeCookieOptions, maxAge: 0 });
}

/**
 * The button on /change-email: approves the change or completes it, for the signed-in account the
 * link belongs to. Nothing the page checked is trusted here. `shown` is what the person read, so a
 * link opened in another tab meanwhile is shown first instead of applied.
 */
export async function changeEmailAction(shown: {
  step: string;
  newEmail: string;
}): Promise<ChangeEmailResult> {
  const session = await getSession();
  const token = (await cookies()).get(EMAIL_CHANGE_COOKIE)?.value;
  const link = await inspectEmailChange(token, session?.user ?? null);
  if (link.state === "sign-in") return { ok: false, signIn: CHANGE_EMAIL_SIGN_IN };
  if (link.state === "other-account") return { ok: false, link };
  if (link.state !== "ready" || !token || !session) {
    await dropLink();
    // "ready" always has both.
    return { ok: false, link: link.state === "ready" ? { state: "broken" } : link };
  }
  if (session.session.impersonatedBy) return { ok: false, error: READ_ONLY_MESSAGE };
  if (link.step !== shown?.step || link.newEmail !== shown.newEmail) return { ok: false, link };

  const requestHeaders = await headers();
  const mail = { suppressed: false, sent: false, ip: clientIp({ headers: requestHeaders }) };
  try {
    await applyingEmailChange.run(token, () =>
      verificationSend.run(mail, () =>
        auth.api.verifyEmail({ query: { token }, headers: requestHeaders }),
      ),
    );
  } catch (error) {
    const now = await inspectEmailChange(token, session.user);
    const moved = now.state !== "ready" && now.state !== "sign-in";
    const fields = errorFields(error);
    // Finished in another tab, or the address was taken, between the check and the write: Better
    // Auth refuses the link or the unique index does.
    const expected = moved && (isAPIError(error) || fields.code === "23505");
    if (!expected) {
      logger.error({
        event: "auth.email_change_failed",
        unit: "log",
        user_id: session.user.id,
        error: fields,
      });
    }
    if (moved) return { ok: false, link: now };
    return { ok: false, error: "Something went wrong. Try again." };
  }
  if (mail.suppressed) {
    return {
      ok: false,
      error:
        "We've already sent this link several times. Open the newest email at your new address, or start again in Settings in an hour.",
    };
  }
  const approved = link.step === "approve";
  if (approved && !mail.sent) {
    return { ok: false, error: "We couldn't send the email. Try again in a minute." };
  }
  await dropLink();
  logger.info({
    event: approved ? "user.email_change_approved" : "user.email_changed",
    unit: "log",
    user_id: session.user.id,
  });
  return {
    ok: true,
    redirectTo: `/app/settings?change=${approved ? "approved" : "done"}#email-heading`,
  };
}
