import "server-only";
import { findAccountForLink } from "@receipt-ocr/core";
import { auth } from "./auth";
import { readLinkClaims } from "./link-claims";
import { runtime } from "./runtime";

export type ConfirmationLink =
  | { state: "pending"; email: string }
  | { state: "used" }
  | { state: "expired" }
  | { state: "broken" };

/**
 * What a confirmation link can still do. Reads only: opening /confirm-email changes nothing.
 * "used" needs a correctly signed link, which only the inbox owner has; expired and broken links
 * never name the address.
 */
export async function inspectConfirmationLink(
  token: string | null | undefined,
): Promise<ConfirmationLink> {
  if (!token) return { state: "broken" };
  const claims = await readLinkClaims(token, (await auth.$context).secret);
  if (typeof claims === "string") return { state: claims };
  if (claims.updateTo !== undefined) return { state: "broken" };
  if (typeof claims.email !== "string" || typeof claims.userId !== "string") {
    return { state: "broken" };
  }
  const row = await runtime.runPromise(
    findAccountForLink(claims.userId, claims.email.toLowerCase()),
  );
  if (!row) return { state: "broken" };
  return row.emailVerified ? { state: "used" } : { state: "pending", email: row.email };
}
