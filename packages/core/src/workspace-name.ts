export const WORKSPACE_NAME_MAX_LENGTH = 80;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** Characters that reverse or reorder the text around them. */
const DIRECTION = /\p{Bidi_Control}/u;
/** Spaces and characters that draw nothing. Fine inside a name (emoji need U+200D), but not alone. */
const BLANK = /[\s\u2800\p{Default_Ignorable_Code_Point}]/gu;

const isBlank = (text: string) => text.replace(BLANK, "") === "";

/**
 * What is wrong with a trimmed workspace name, or null when it can be saved. Names reach
 * invitation mail and every member's UI, so they are plain text someone can read. Names stored
 * before a rule was added stay as they are until the next rename.
 */
export function workspaceNameProblem(name: string) {
  if (isBlank(name)) return "blank";
  if (name.length > WORKSPACE_NAME_MAX_LENGTH) return "too-long";
  if (/[<>]/.test(name)) return "brackets";
  if (CONTROL.test(name) || DIRECTION.test(name)) return "hidden";
  return null;
}

export type WorkspaceNameProblem = NonNullable<ReturnType<typeof workspaceNameProblem>>;

const ERRORS: Record<WorkspaceNameProblem, string> = {
  blank: "Workspace name is required.",
  "too-long": `Workspace name must be ${WORKSPACE_NAME_MAX_LENGTH} characters or fewer.`,
  brackets: "Workspace name can't contain < or >.",
  hidden: "Workspace name can't contain hidden characters.",
};

/** The trimmed name, or why it can't be saved. */
export function parseWorkspaceName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === "string" ? raw.trim() : "";
  const problem = workspaceNameProblem(name);
  return problem ? { ok: false, error: ERRORS[problem] } : { ok: true, name };
}

const SUFFIX = "'s Workspace";

/** "<name>'s Workspace" from a user's display name, cleaned to pass `parseWorkspaceName`. */
export function personalWorkspaceName(user: { name?: string | null; email: string }): string {
  const source = user.name?.trim() || user.email.split("@")[0] || "Personal";
  const owner = source
    .replace(/[<>\u0000-\u001f\u007f-\u009f\p{Bidi_Control}]/gu, "")
    .trim()
    .slice(0, WORKSPACE_NAME_MAX_LENGTH - SUFFIX.length)
    .trim();
  return `${isBlank(owner) ? "Personal" : owner}${SUFFIX}`;
}
