import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { format, inspect } from "node:util";
import { Cause, Data, Effect, Exit, Option } from "effect";
import { describe, expect, it } from "vitest";
import { BackupDispatchError } from "../src/backups/dispatch";
import { BackupStageFailed } from "../src/backups/runner";
import {
  BillingProviderError,
  DbError,
  NotConfigured,
  OcrError,
  StorageError,
} from "../src/errors";

const SECRET = "params: jane@example.com, TOTAL 9.50";
const cause = new Error(SECRET);

const errors = [
  new DbError({ message: "Database request failed", cause, atCommit: true }),
  new NotConfigured({ message: "Off", cause }),
  new StorageError({ message: "Storage failed", kind: "not-found", cause }),
  new BillingProviderError({ message: "Paddle failed", kind: "network", cause }),
  new OcrError({ message: "Extraction failed", kind: "timeout", attempts: [], cause }),
  new BackupDispatchError({ kind: "network", cause }),
  new BackupStageFailed({ stage: "upload", code: "unexpected", cause }),
];

describe("an error that carries a cause", () => {
  it.each(errors.map((error) => [error._tag, error] as const))(
    "%s keeps the cause readable and out of everything printed",
    async (_tag, error) => {
      expect(error.cause).toBe(cause);
      const exit = await Effect.runPromiseExit(Effect.fail(error));
      const rejected = await Effect.runPromise(Effect.fail(error)).catch((e: unknown) => e);
      expect(rejected).toBe(error);
      const printed = [error, exit, new Error("wrapped", { cause: error })].flatMap((value) => [
        inspect(value, { depth: 10 }),
        inspect(value, { customInspect: false, depth: 10 }),
        JSON.stringify(value),
      ]);
      printed.push(String(error), format("%s", error), error.stack ?? "");
      for (const text of printed) expect(text).not.toContain("jane@example.com");
      expect(inspect(error)).toContain(error._tag);
    },
  );

  // The Docker image runs on Bun, which prints causes its own way.
  it.each(["node", "bun"])("isn't printed by %s when nothing catches it", (runtime) => {
    const script = `
      const { DbError } = await import(${JSON.stringify(join(import.meta.dirname, "../src/errors.ts"))});
      const error = new DbError({ message: "Database request failed", cause: new Error(process.env.SECRET) });
      console.error(error, new Error("wrapped", { cause: error }));
      Promise.reject(error);
    `;
    const { status, stderr } = spawnSync(runtime, ["--input-type=module", "-e", script], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, SECRET },
    });
    expect(status).toBe(1);
    expect(stderr).toContain("Database request failed");
    expect(stderr).not.toContain("jane@example.com");
  });

  it("would be printed with Effect's own base class", () => {
    class Plain extends Data.TaggedError("Plain")<{ readonly cause: unknown }> {}
    expect(inspect(new Plain({ cause }))).toContain("jane@example.com");
  });
});

// Effect 3 still recovered here. Every clean-up of ours therefore handles its own failure.
it("loses a typed error when a clean-up after it dies: no handler runs", async () => {
  const exit = await Effect.runPromiseExit(
    Effect.fail(new DbError({ message: "Database request failed" })).pipe(
      Effect.ensuring(Effect.die(new Error("clean-up failed"))),
      Effect.catchTag("DbError", () => Effect.succeed("recovered")),
    ),
  );
  expect(Exit.isFailure(exit) && Option.isNone(Cause.findErrorOption(exit.cause))).toBe(true);
});
