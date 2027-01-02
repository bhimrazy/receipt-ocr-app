import { describe, expect, it } from "vitest";
import { confirmTextMatches } from "@receipt-ocr/ui/components/confirm-dialog";

describe("confirmTextMatches", () => {
  it("accepts what a phone keyboard makes of the name", () => {
    expect(confirmTextMatches("Pat’s Workspace ", "Pat's Workspace")).toBe(true);
    expect(confirmTextMatches("“Acme”", '"Acme"')).toBe(true);
    expect(confirmTextMatches("Pat's", "Pat’s")).toBe(true);
  });

  it("accepts a name as it looks, whatever it is made of", () => {
    expect(confirmTextMatches("Corner Shop", "Corner\u00a0Shop")).toBe(true);
    expect(confirmTextMatches("Caf\u00e9", "Cafe\u0301")).toBe(true);
    expect(confirmTextMatches("Pat's", "Pat\u02bcs")).toBe(true);
    // Stored before names with these were refused; they can still be deleted.
    expect(confirmTextMatches("Acme", "\u202eAc\u200bme")).toBe(true);
  });

  it("still asks for the whole name, case and inner spaces included", () => {
    expect(confirmTextMatches("pat's workspace", "Pat's Workspace")).toBe(false);
    expect(confirmTextMatches("Pat's  Workspace", "Pat's Workspace")).toBe(false);
    expect(confirmTextMatches("", "Acme")).toBe(false);
  });
});
