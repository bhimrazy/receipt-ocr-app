import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRecipients, poolUrl } from "../../src/backups/cli";

describe("parseRecipients", () => {
  it("takes age recipients one per line or comma-separated", () => {
    expect(parseRecipients("age1abc\nage1def, age1ghi")).toEqual(["age1abc", "age1def", "age1ghi"]);
    expect(parseRecipients("age1pq1abc,age1tagpq1def")).toEqual(["age1pq1abc", "age1tagpq1def"]);
  });

  it.each(["age1pq1def", "age1tagpq1def"])(
    "refuses a post-quantum key (%s) next to a classic one, which age can't encrypt to together",
    (postQuantum) => {
      expect(() => parseRecipients(`age1abc\n${postQuantum}`)).toThrow(/can't mix/);
    },
  );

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

describe("a run with no database configured", () => {
  it.each(["schedule", "manual"])("fails and says where the set-up steps are (%s)", (trigger) => {
    const cli = join(import.meta.dirname, "../../src/backups/cli.ts");
    const { status, stderr } = spawnSync("bun", [cli], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, BACKUP_TRIGGER: trigger, GITHUB_ACTIONS: "true" },
    });
    expect(status).toBe(1);
    expect(stderr).toMatch(/^::error::backup: no backup exists for this run.*section 11\.\n$/);
  });
});

it("stops on a blank bucket endpoint, as an unset Actions secret leaves it", () => {
  const cli = join(import.meta.dirname, "../../src/backups/cli.ts");
  const { status, stderr } = spawnSync("bun", [cli], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      BACKUP_DATABASE_URL: "postgres://u:p@localhost:1/none",
      BACKUP_ENCRYPTION_PUBLIC_KEYS: "age1abc",
      BACKUP_S3_BUCKET: "backups",
      BACKUP_S3_ACCESS_KEY_ID: "id",
      BACKUP_S3_SECRET_ACCESS_KEY: "secret",
      BACKUP_S3_ENDPOINT: "",
    },
  });
  expect(status).toBe(1);
  expect(stderr).toBe("backup: The backup bucket is not configured (BACKUP_S3_*).\n");
});
