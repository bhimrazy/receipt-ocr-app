import { describe, expect, it } from "vitest";
import { containerReachableUrl, dumpUrl, publicErrorLines } from "../../src/backups/postgres-tools";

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

describe("dumpUrl", () => {
  it("verifies a remote host against the given CA or the system's, never just requires TLS", () => {
    const remote = "postgres://u:p@pooler.example.com:5432/db?sslmode=require";
    const withCa = new URL(dumpUrl(remote, "/work/source-ca.pem"));
    expect(withCa.searchParams.get("sslmode")).toBe("verify-full");
    expect(withCa.searchParams.get("sslrootcert")).toBe("/work/source-ca.pem");
    expect(new URL(dumpUrl(remote, null)).searchParams.get("sslrootcert")).toBe("system");
  });

  it("leaves a local database as it is", () => {
    expect(dumpUrl("postgres://u:p@localhost:5432/db", null)).toBe(
      "postgres://u:p@host.docker.internal:5432/db",
    );
  });
});

describe("publicErrorLines", () => {
  it("keeps the error line and drops the lines that can quote row values", () => {
    const stderr = [
      'pg_restore: error: could not execute query: ERROR:  insert or update on table "step_up_events" violates foreign key constraint',
      'DETAIL:  Key (session_id)=(secret-session-id) is not present in table "session".',
      "CONTEXT:  COPY step_up_events, line 1",
      "Command was: COPY public.step_up_events FROM stdin;",
      "pg_restore: some progress line",
    ].join("\n");
    const lines = publicErrorLines(stderr);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("violates foreign key constraint");
    expect(lines.join("\n")).not.toContain("secret-session-id");
  });

  it("hides hosts, addresses, users and values inside an error line", () => {
    const lines = publicErrorLines(
      [
        'pg_dump: error: connection to server at "db.example.com" (203.0.113.7), port 5432 failed: FATAL:  password authentication failed for user "postgres.secretref"',
        'pg_dump: error: connection to server at "db.example.com" (2001:db8::7), port 5432 failed: timeout',
        "psql: error: FATAL:  (ENOTFOUND) tenant/user postgres.secretref not found",
        "pg_dump: error: SSL error: certificate for db.example.com is not valid",
        'pg_restore: error: ERROR:  invalid input syntax for type uuid: "a "secret" value"',
      ].join("\n"),
    );
    expect(lines).toHaveLength(5);
    expect(lines.join("\n")).not.toMatch(/example|203\.0|2001|secret/);
    expect(lines[0]).toContain("password authentication failed for user");
    expect(lines[2]).toContain("not found");
    expect(lines[4]).toContain("invalid input syntax for type uuid");
  });

  it("cuts long lines and keeps at most five", () => {
    const lines = publicErrorLines(
      Array.from({ length: 9 }, () => `error: ${"x".repeat(300)}`).join("\n"),
    );
    expect(lines).toHaveLength(5);
    expect(lines[0]!.length).toBeLessThanOrEqual(201);
  });
});
