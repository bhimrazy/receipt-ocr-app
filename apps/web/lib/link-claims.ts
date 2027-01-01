import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyJWT } from "better-auth/crypto";

export interface LinkClaims {
  email?: unknown;
  userId?: unknown;
  updateTo?: unknown;
  requestType?: unknown;
  exp?: unknown;
}

/** A link token's claims without checking its signature: never enough to allow anything. */
export function unverifiedClaims(token: string): LinkClaims | null {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Whether we signed this token (HS256, as Better Auth's `signJWT` does), expired or not. */
function signedByUs(token: string, secret: string): boolean {
  const [header, payload, signature = ""] = token.split(".");
  const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  const given = Buffer.from(signature, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** A link token's claims. `verifyJWT` answers null for an expired token and a forged one alike. */
export async function readLinkClaims(
  token: string,
  secret: string,
): Promise<LinkClaims | "expired" | "broken"> {
  const claims = await verifyJWT<LinkClaims>(token, secret);
  if (claims) return claims;
  const exp = signedByUs(token, secret) ? unverifiedClaims(token)?.exp : undefined;
  return typeof exp === "number" && exp * 1000 <= Date.now() ? "expired" : "broken";
}
