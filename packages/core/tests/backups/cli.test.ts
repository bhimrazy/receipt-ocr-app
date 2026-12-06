import { describe, expect, it } from "vitest";
import { parseRecipients } from "../../src/backups/cli";

describe("parseRecipients", () => {
  it("takes age recipients one per line or comma-separated", () => {
    expect(parseRecipients("age1abc\nage1pq1def, age1ghi")).toEqual([
      "age1abc",
      "age1pq1def",
      "age1ghi",
    ]);
  });

  it("refuses none, and anything that isn't a public key", () => {
    expect(() => parseRecipients("")).toThrow(/age public keys/);
    expect(() => parseRecipients("AGE-SECRET-KEY-1ABC")).toThrow(/age public keys/);
  });
});
