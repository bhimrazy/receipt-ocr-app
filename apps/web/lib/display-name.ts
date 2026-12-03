export const DISPLAY_NAME_MAX = 80;

/**
 * A display name as stored: format characters (bidi overrides, zero-width marks) removed, control
 * characters and runs of whitespace turned into one space, and at most 80 characters (code points,
 * so an emoji is never split). Names reach other members' screens, exports and admin pages.
 */
export function cleanDisplayName(name: string): string {
  const plain = name
    .replace(/\p{Cf}/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return Array.from(plain).slice(0, DISPLAY_NAME_MAX).join("").trimEnd();
}

/** For `databaseHooks.user.create.before` and `update.before`: cleans `name` when it is set. */
export function withCleanName<T extends { name?: unknown }>(data: T) {
  if (typeof data.name !== "string") return undefined;
  return { data: { ...data, name: cleanDisplayName(data.name) } };
}
