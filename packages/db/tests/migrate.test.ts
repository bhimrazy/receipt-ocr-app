import { describe, expect, it } from "vitest";
import { migrationErrorSummary } from "../src/migrate";

/** What pg throws, as drizzle wraps it. */
function wrapped(
  fields: Record<string, unknown>,
  query = '-- a comment\nALTER TABLE "x" DROP CONSTRAINT y;',
) {
  const pgError = Object.assign(new Error(String(fields.message ?? "")), {
    severity: "ERROR",
    detail: 'Key (session_id)=(secret-value) is not present in table "session".',
    ...fields,
  });
  return Object.assign(new Error(`Failed query: ${query}\nparams: secret-param`), {
    query,
    params: ["secret-param"],
    cause: pgError,
  });
}

describe("migrationErrorSummary", () => {
  it("names the code, the failing statement and the objects, without DETAIL or parameters", () => {
    const summary = migrationErrorSummary(
      wrapped({
        code: "23503",
        message: 'insert or update on table "step_up_events" violates foreign key constraint "fk"',
        table: "step_up_events",
        constraint: "fk",
      }),
    );
    expect(summary).toEqual({
      code: "23503",
      statement: 'ALTER TABLE "x" DROP CONSTRAINT y;',
      message: 'insert or update on table "step_up_events" violates foreign key constraint "fk"',
      table: "step_up_events",
      constraint: "fk",
    });
    expect(JSON.stringify(summary)).not.toMatch(/secret/);
  });

  it("reports a lock timeout", () => {
    expect(
      migrationErrorSummary(
        wrapped({ code: "55P03", message: "canceling statement due to lock timeout" }),
      ),
    ).toMatchObject({ code: "55P03", message: "canceling statement due to lock timeout" });
  });

  it("leaves out a message that can quote a row value or the connection's user", () => {
    for (const [code, message] of [
      ["22P02", 'invalid input syntax for type uuid: "secret"'],
      ["28P01", 'password authentication failed for user "postgres.secret"'],
      ["XX000", "(ENOTFOUND) tenant/user postgres.secret not found"],
    ]) {
      const summary = migrationErrorSummary(wrapped({ code, message, table: "receipts" }));
      expect(summary).toMatchObject({ code, table: "receipts" });
      expect(summary).not.toHaveProperty("message");
    }
  });

  it("keeps Node's code for a connection failure, never its message", () => {
    const error = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
    expect(migrationErrorSummary(error)).toEqual({ code: "ECONNREFUSED", class: "Error" });
  });

  it("says when the failure isn't a Postgres error, without its message", () => {
    expect(migrationErrorSummary(new TypeError("connect ECONNREFUSED 10.0.0.1:5432"))).toEqual({
      code: "not_a_postgres_error",
      class: "TypeError",
    });
  });
});
