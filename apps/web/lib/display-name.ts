export const DISPLAY_NAME_MAX = 80;

/** Zero-width non-joiner and joiner: format characters that Indic and Persian script and emoji need. */
const JOINERS = new Set([0x200c, 0x200d].map((code) => String.fromCodePoint(code)));

/**
 * A display name as stored: format characters (bidi overrides, zero-width spaces) removed, control
 * characters and runs of whitespace turned into one space, and at most 80 characters as a reader
 * counts them (graphemes, so a flag or an accented letter is never split). Names reach other
 * members' screens, exports and admin pages.
 */
export function cleanDisplayName(name: string): string {
  const plain = name
    .replace(/\p{Cf}/gu, (char) => (JOINERS.has(char) ? char : ""))
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  // Built here, not at module load: client components import this file for DISPLAY_NAME_MAX.
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const kept: string[] = [];
  for (const { segment } of graphemes.segment(plain)) {
    if (kept.length === DISPLAY_NAME_MAX) break;
    kept.push(segment);
  }
  return kept.join("").trimEnd();
}

/** For `databaseHooks.user.create.before`: never stores an empty name (OAuth profiles may lack one). */
export function nameOnCreate(user: { name?: unknown; email: string }) {
  const name = typeof user.name === "string" ? cleanDisplayName(user.name) : "";
  return { data: { name: name || cleanDisplayName(user.email.split("@")[0] ?? "") || "User" } };
}

/**
 * For `databaseHooks.user.update.before`: only the cleaned name, so other hooks' changes stand.
 * `undefined` when the update doesn't set a name, `null` when the name cleans to nothing.
 */
export function nameOnUpdate(data: { name?: unknown }) {
  if (typeof data.name !== "string") return undefined;
  const name = cleanDisplayName(data.name);
  return name ? { data: { name } } : null;
}
