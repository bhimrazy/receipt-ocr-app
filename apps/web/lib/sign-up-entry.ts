/**
 * Where a sign-up began, for pages that link to `/sign-up?from=<entry>` (the signed-out receipt-to-CSV
 * page). The sign-up page keeps a valid value in a short-lived cookie, which survives the Google and
 * GitHub round trip and the email confirmation; the sign-up hook reads it and sends it as `entry` on
 * `signed_up`. Only values on this list are kept, so the param can't carry anything else (no ids,
 * emails or free text).
 */
export const SIGN_UP_ENTRIES = ["receipt-to-csv"] as const;
export type SignUpEntry = (typeof SIGN_UP_ENTRIES)[number];

export const SIGN_UP_ENTRY_COOKIE = "signup_from";

const isEntry = (value: unknown): value is SignUpEntry =>
  typeof value === "string" && (SIGN_UP_ENTRIES as readonly string[]).includes(value);

/** A `?from=` value (the first, if repeated) when it is on the list, else undefined. */
export function parseSignUpEntry(value: string | string[] | undefined): SignUpEntry | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return isEntry(first) ? first : undefined;
}

/** Keeps the entry for an hour, long enough for an OAuth round trip or a confirmation email. */
export function rememberSignUpEntry(entry: SignUpEntry): void {
  document.cookie = `${SIGN_UP_ENTRY_COOKIE}=${entry}; Path=/; Max-Age=3600; SameSite=Lax`;
}

/** Server side: the entry a request's cookies carry, if it is still on the list. */
export function signUpEntryFromCookies(
  cookieHeader: string | null | undefined,
): SignUpEntry | undefined {
  for (const part of (cookieHeader ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === SIGN_UP_ENTRY_COOKIE && isEntry(value)) return value;
  }
  return undefined;
}
