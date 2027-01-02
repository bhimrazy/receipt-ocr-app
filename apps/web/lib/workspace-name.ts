// Same rule as packages/core workspace-name.ts: 1–80 characters, no angle brackets or control characters.
export const WORKSPACE_NAME_MAX = 80;
export const WORKSPACE_NAME_RULE = "Up to 80 characters, without < or >.";

/** What to tell someone about the trimmed name they typed, or null when it can be saved. */
export function workspaceNameError(name: string): string | null {
  if (!name) return "Enter a name for the workspace.";
  if (name.length > WORKSPACE_NAME_MAX || /[<>\u0000-\u001f\u007f-\u009f]/.test(name)) {
    return "Remove < and > from the name.";
  }
  return null;
}
