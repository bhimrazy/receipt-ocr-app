import "server-only";
import { findEmailChange } from "@receipt-ocr/core";
import { auth } from "./auth";
import { readEmailChangeToken, type EmailChangeStep } from "./email-change-link";
import { requireEmailVerification } from "./env";
import { runtime } from "./runtime";

/** What /change-email shows for the link this browser holds. */
export type EmailChangeView =
  | { state: "ready"; step: EmailChangeStep; email: string; newEmail: string }
  | { state: "other-account"; signedInAs: string }
  | { state: "taken"; newEmail: string }
  | { state: "done"; signedIn: boolean }
  | { state: "expired" }
  | { state: "broken" };

/**
 * Whether an email-change link can still be used, and by this session. Reads only. The two
 * addresses are given only to the account that is changing them; "sign-in" is a link that works,
 * opened where nobody is signed in.
 */
export async function inspectEmailChange(
  token: string | undefined,
  user: { id: string; email: string } | null,
): Promise<EmailChangeView | { state: "sign-in" }> {
  if (!token) return { state: "broken" };
  const link = await readEmailChangeToken(token, (await auth.$context).secret);
  if (typeof link === "string") return { state: link };
  const account = await runtime.runPromise(findEmailChange(link.userId, link.newEmail));
  // An unconfirmed account keeps its address until it is confirmed (/change-email refuses it too).
  if (!account || (requireEmailVerification && !account.emailVerified)) return { state: "broken" };
  const done = account.email === link.newEmail;
  if (!done && account.email !== link.email) return { state: "broken" };
  if (user && user.id !== link.userId) return { state: "other-account", signedInAs: user.email };
  if (done) return { state: "done", signedIn: Boolean(user) };
  if (!user) return { state: "sign-in" };
  // Only for the link the new inbox received: the other one must not say which addresses are used.
  if (account.taken && link.step === "confirm") return { state: "taken", newEmail: link.newEmail };
  return { state: "ready", step: link.step, email: account.email, newEmail: link.newEmail };
}
