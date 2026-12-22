import "server-only";
import { findAccountForLink } from "@receipt-ocr/core";
import { verifyJWT } from "better-auth/crypto";
import { auth } from "./auth";
import { runtime } from "./runtime";

export type ConfirmationLink =
  | { state: "pending"; email: string }
  | { state: "used" }
  | { state: "expired" }
  | { state: "broken" };

const unverifiedClaims = (token: string): { exp?: unknown } | null => {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
};

/**
 * What a confirmation link can still do. Reads only: opening /confirm-email changes nothing.
 * "used" needs a correctly signed link, which only the inbox owner has; expired and broken links
 * never name the address.
 */
export async function inspectConfirmationLink(
  token: string | null | undefined,
): Promise<ConfirmationLink> {
  if (!token) return { state: "broken" };
  const claims = await verifyJWT<{ email?: unknown; userId?: unknown; updateTo?: unknown }>(
    token,
    (await auth.$context).secret,
  );
  if (!claims) {
    // A bad signature with a past expiry reads as expired; that reveals nothing either way.
    const exp = unverifiedClaims(token)?.exp;
    return typeof exp === "number" && exp * 1000 < Date.now()
      ? { state: "expired" }
      : { state: "broken" };
  }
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
