import {
  WORKSPACE_NAME_MAX_LENGTH,
  workspaceNameProblem,
  type WorkspaceNameProblem,
} from "@receipt-ocr/core/workspace-name";

export const WORKSPACE_NAME_MAX = WORKSPACE_NAME_MAX_LENGTH;
export const WORKSPACE_NAME_RULE = `Up to ${WORKSPACE_NAME_MAX} characters, without < or >.`;

const WHAT_TO_DO: Record<WorkspaceNameProblem, string> = {
  blank: "Enter a name for the workspace.",
  "too-long": `Use ${WORKSPACE_NAME_MAX} characters or fewer.`,
  brackets: "Remove < and > from the name.",
  hidden: "This name has hidden characters. Clear it and type it again.",
};

/** What to tell someone about the trimmed name they typed, or null when it can be saved. */
export function workspaceNameError(name: string): string | null {
  const problem = workspaceNameProblem(name);
  return problem && WHAT_TO_DO[problem];
}
