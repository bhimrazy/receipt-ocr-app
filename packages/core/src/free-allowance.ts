import { createHmac } from "node:crypto";

/**
 * One mailbox, one key: lowercase, no `+tag`, and for Gmail no dots (it ignores them; other
 * providers may not). For counting only, never to sign in or send mail: a few servers allow a
 * real `+` in an address.
 */
export function mailboxKey(email: string): string {
  const [rawLocal = "", rawDomain = ""] = email
    .trim()
    .toLowerCase()
    .split(/@(?=[^@]*$)/);
  const gmail = rawDomain === "gmail.com" || rawDomain === "googlemail.com";
  // An address that starts with "+" has no name before the tag: keep it whole.
  let local = rawLocal.split("+")[0] || rawLocal;
  if (gmail) local = local.replaceAll(".", "");
  return `${local}@${gmail ? "gmail.com" : rawDomain}`;
}

/**
 * The owner's mailbox as `ocr_rounds.allowance_key` stores it, once per configured auth secret,
 * current first: new rounds get the first, and counting matches them all, so a rotated secret
 * keeps the count. Keyed, so the ledger can't be matched against a list of addresses. Never log
 * these. Empty without an address or a secret: such rounds count by workspace only.
 */
export const allowanceKeys = (secrets: readonly string[], ownerEmail: string | null): string[] =>
  ownerEmail
    ? secrets.map((secret) =>
        createHmac("sha256", createHmac("sha256", secret).update("free-allowance:v1").digest())
          .update(mailboxKey(ownerEmail))
          .digest("base64url"),
      )
    : [];
