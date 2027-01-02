import { describe, expect, it } from "vitest";
import { workspaceNameError } from "@/lib/workspace-name";

describe("workspaceNameError", () => {
  it.each([
    ["", "Enter a name for the workspace."],
    ["\u200b", "Enter a name for the workspace."],
    ["a".repeat(81), "Use 80 characters or fewer."],
    ["<b>Acme</b>", "Remove < and > from the name."],
    ["Acme\u202e", "This name has hidden characters. Clear it and type it again."],
    ["Ann & Bo's  café", null],
  ])("says what to fix in %j", (name, message) => {
    expect(workspaceNameError(name)).toBe(message);
  });
});
