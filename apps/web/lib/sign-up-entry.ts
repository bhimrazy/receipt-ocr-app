/**
 * Where a sign-up began, for pages that link to `/sign-up?from=<entry>` (the signed-out receipt-to-CSV
 * page). No cookie: the sign-up form sends the value with the request, as an extra field of the email
 * sign-up body or as `additionalData` on the Google or GitHub sign-in (which Better Auth carries
 * through the provider redirect in its state). The sign-up hook reads it and sends it as `entry` on
 * `signed_up`. Only values on this list are kept, on the page and again on the server, so the value
 * can't carry anything else (no ids, emails or free text).
 */
export const SIGN_UP_ENTRIES = ["receipt-to-csv"] as const;
export type SignUpEntry = (typeof SIGN_UP_ENTRIES)[number];

export const isSignUpEntry = (value: unknown): value is SignUpEntry =>
  typeof value === "string" && (SIGN_UP_ENTRIES as readonly string[]).includes(value);

/** A `?from=` value (the first, if repeated) when it is on the list, else undefined. */
export function parseSignUpEntry(value: string | string[] | undefined): SignUpEntry | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return isSignUpEntry(first) ? first : undefined;
}

/** The `entry` of a request body or an OAuth state (both client-supplied), if it is on the list. */
function signUpEntryFrom(source: unknown): SignUpEntry | undefined {
  const entry = (source as { entry?: unknown } | null | undefined)?.entry;
  return isSignUpEntry(entry) ? entry : undefined;
}

/** Email sign-ups carry it in the body, Google and GitHub in the OAuth state; never the other way round. */
export const signUpEntryFor = (path: string | undefined, body: unknown, oauthState: unknown) =>
  signUpEntryFrom(path === "/sign-up/email" ? body : oauthState);

/** The entry to send with a sign-up: none for a sign-in, or when the browser sends GPC or DNT. */
export const entryToSend = (
  entry: SignUpEntry | undefined,
  isSignUp: boolean,
  signals: { gpc: boolean; dnt: boolean },
): { entry?: SignUpEntry } => (entry && isSignUp && !signals.gpc && !signals.dnt ? { entry } : {});
