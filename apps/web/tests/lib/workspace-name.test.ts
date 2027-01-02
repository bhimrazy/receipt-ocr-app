import { parseWorkspaceName } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import { workspaceNameError } from "@/lib/workspace-name";

describe("workspaceNameError", () => {
  it("says what to fix", () => {
    expect(workspaceNameError("")).toBe("Enter a name for the workspace.");
    expect(workspaceNameError("<b>Acme</b>")).toBe("Remove < and > from the name.");
    expect(workspaceNameError("Ann & Bo's  café")).toBeNull();
  });

  it("agrees with the server's rule", () => {
    for (const name of [
      "",
      "A",
      "a".repeat(80),
      "a".repeat(81),
      "a<b",
      "a>b",
      "a\tb",
      "a\u0085b",
    ]) {
      expect(workspaceNameError(name) === null, JSON.stringify(name)).toBe(
        parseWorkspaceName(name).ok,
      );
    }
  });
});
