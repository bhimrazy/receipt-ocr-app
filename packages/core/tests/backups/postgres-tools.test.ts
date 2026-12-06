import { describe, expect, it } from "vitest";
import { containerReachableUrl } from "../../src/backups/postgres-tools";

describe("containerReachableUrl", () => {
  it("points localhost at the host, and leaves remote hosts alone", () => {
    expect(containerReachableUrl("postgres://u:p@localhost:5433/db")).toBe(
      "postgres://u:p@host.docker.internal:5433/db",
    );
    expect(containerReachableUrl("postgres://u:p@pooler.example.com:5432/db?sslmode=require")).toBe(
      "postgres://u:p@pooler.example.com:5432/db?sslmode=require",
    );
  });
});
