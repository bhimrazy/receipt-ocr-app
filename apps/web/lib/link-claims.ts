import "server-only";

/** A link token's claims without checking its signature: never enough to allow anything. */
export function unverifiedClaims(
  token: string,
): { email?: unknown; userId?: unknown; updateTo?: unknown; exp?: unknown } | null {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
