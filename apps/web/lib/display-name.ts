export const DISPLAY_NAME_MAX = 80;

/** Bounds storage: a grapheme can carry any number of combining marks. */
const DISPLAY_NAME_MAX_CODE_POINTS = 320;

const chars = (...codes: number[]) => new Set(codes.map((code) => String.fromCodePoint(code)));

/** Zero-width non-joiner and joiner: format characters that Indic and Persian script and emoji need. */
const JOINERS = chars(0x200c, 0x200d);

/** Characters that draw nothing on their own: a name made only of these (and spaces) is empty. */
const FILLERS = chars(0x200c, 0x200d, 0x3164, 0x2800, 0x115f, 0x1160, 0xffa0);

/**
 * A display name as stored: format characters (bidi overrides, zero-width spaces) removed, control
 * characters and runs of whitespace turned into one space, at most 80 characters as a reader counts
 * them (graphemes, so a flag or an accented letter is never split) and at most 320 code points.
 * Empty when nothing visible is left. Names reach other members' screens, exports and admin pages.
 */
export function cleanDisplayName(name: string): string {
  let plain = "";
  let codePoints = 0;
  // A bounded prefix: twice the cap leaves room for the characters removed below.
  for (const char of name) {
    if (codePoints > DISPLAY_NAME_MAX_CODE_POINTS * 2) break;
    plain += char;
    codePoints += 1;
  }
  plain = plain
    // Half a surrogate pair, as Postgres would store it.
    .replace(/\p{Cs}/gu, "\uFFFD")
    .replace(/\p{Cf}/gu, (char) => (JOINERS.has(char) ? char : ""))
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  // Built here, not at module load: client components import this file for DISPLAY_NAME_MAX.
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const kept: string[] = [];
  let used = 0;
  for (const { segment } of graphemes.segment(plain)) {
    const size = Array.from(segment).length;
    if (kept.length === DISPLAY_NAME_MAX || used + size > DISPLAY_NAME_MAX_CODE_POINTS) break;
    kept.push(segment);
    used += size;
  }
  const cleaned = kept.join("").trimEnd();
  return Array.from(cleaned).every((char) => FILLERS.has(char) || char === " ") ? "" : cleaned;
}

/** For `databaseHooks.user.create.before`: never stores an empty name (OAuth profiles may lack one). */
export function nameOnCreate(user: { name?: unknown; email: string }) {
  const name = typeof user.name === "string" ? cleanDisplayName(user.name) : "";
  return { data: { name: name || cleanDisplayName(user.email.split("@")[0] ?? "") || "User" } };
}

/**
 * What an email sign-up stores of its name and image. The form asks for no image, so one in the
 * request is dropped; Google and GitHub profiles keep theirs.
 */
export const emailSignUpFields = (user: { name?: unknown; email: string }) => ({
  ...nameOnCreate(user).data,
  image: null,
});

/**
 * For `databaseHooks.user.update.before`: only the cleaned name, so other hooks' changes stand.
 * `undefined` when the update doesn't set a name, `null` when the name cleans to nothing.
 */
export function nameOnUpdate(data: { name?: unknown }) {
  if (typeof data.name !== "string") return undefined;
  const name = cleanDisplayName(data.name);
  return name ? { data: { name } } : null;
}
