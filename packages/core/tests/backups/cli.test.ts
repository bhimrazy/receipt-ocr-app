import { describe, expect, it } from "vitest";
import { parseRecipients, poolUrl } from "../../src/backups/cli";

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

describe("poolUrl", () => {
  it("verifies a remote host against the public CAs when no CA is given", () => {
    const url = new URL(
      poolUrl("postgres://u:p@pooler.example.com:5432/db?sslmode=require", undefined),
    );
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
  });

  it("leaves the URL to the CA when one is given, and local hosts as they are", () => {
    const remote = "postgres://u:p@pooler.example.com:5432/db";
    expect(poolUrl(remote, "-----BEGIN CERTIFICATE-----")).toBe(remote);
    expect(poolUrl("postgres://u:p@localhost:5433/db", undefined)).toBe(
      "postgres://u:p@localhost:5433/db",
    );
  });
});
