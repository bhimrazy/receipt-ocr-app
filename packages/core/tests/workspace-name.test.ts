import { describe, expect, it } from "vitest";
import { parseWorkspaceName, personalWorkspaceName } from "../src/workspace-name";

describe("parseWorkspaceName", () => {
  it("accepts and trims a normal name", () => {
    expect(parseWorkspaceName("  Acme & Co's books ")).toEqual({
      ok: true,
      name: "Acme & Co's books",
    });
  });

  it.each([
    ["markup", 'Acme</strong><h1 style="color:red">locked</h1>'],
    ["a lone angle bracket", "a > b"],
    ["a newline", "Acme\nVerify your password"],
    ["a C1 control", "Acme\u0085"],
    ["only whitespace", "   "],
    ["only a zero-width space", "\u200b"],
    ["only a Hangul filler", "\u3164"],
    ["a right-to-left override", "Acme\u202egpj"],
    ["a direction mark", "Acme\u200f"],
    ["more than 80 characters", "x".repeat(81)],
    ["a 20,000-character name", "x".repeat(20_000)],
    ["a non-string", 42],
  ])("rejects %s", (_label, value) => {
    expect(parseWorkspaceName(value).ok).toBe(false);
  });

  it("keeps joined emoji and names in any script", () => {
    for (const name of [
      "Family \u{1f468}\u200d\u{1f469}\u200d\u{1f467}",
      "مقهى الركن",
      "पसल",
      "街角の店",
    ]) {
      expect(parseWorkspaceName(name)).toEqual({ ok: true, name });
    }
  });

  it("allows exactly 80 characters", () => {
    expect(parseWorkspaceName("x".repeat(80)).ok).toBe(true);
  });
});

describe("personalWorkspaceName", () => {
  it("always produces a valid workspace name", () => {
    for (const name of [
      "Ann",
      "<script>alert(1)</script>",
      "y".repeat(500),
      "\n\t",
      "\u202eAnn",
      "\u200b",
      null,
    ]) {
      const result = personalWorkspaceName({ name, email: "z@example.com" });
      expect(parseWorkspaceName(result)).toEqual({ ok: true, name: result });
    }
  });

  it("keeps the familiar format", () => {
    expect(personalWorkspaceName({ name: "Ann", email: "a@example.com" })).toBe("Ann's Workspace");
    expect(personalWorkspaceName({ email: "bob@example.com" })).toBe("bob's Workspace");
  });
});
