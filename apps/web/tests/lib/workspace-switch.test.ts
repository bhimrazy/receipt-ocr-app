import { describe, expect, it } from "vitest";
import { pathAfterWorkspaceSwitch } from "@/lib/workspace-switch";

describe("pathAfterWorkspaceSwitch", () => {
  it("sends a receipt page to the receipts list", () => {
    expect(pathAfterWorkspaceSwitch("/app/receipts/9b1f0c1e-0000-4000-8000-000000000000")).toBe(
      "/app/receipts",
    );
  });

  it("keeps the groups page and other sections", () => {
    expect(pathAfterWorkspaceSwitch("/app/receipts/groups")).toBe("/app/receipts/groups");
    expect(pathAfterWorkspaceSwitch("/app/settings/members")).toBe("/app/settings/members");
    expect(pathAfterWorkspaceSwitch("/app")).toBe("/app");
  });

  it("drops group filters and the page number, and keeps the other filters", () => {
    expect(pathAfterWorkspaceSwitch("/app/receipts", "?group=a&group=b&status=failed&page=3")).toBe(
      "/app/receipts?status=failed",
    );
    expect(pathAfterWorkspaceSwitch("/app/spending", "?group=a")).toBe("/app/spending");
  });
});
