import { Effect } from "effect";
import { expect, it } from "vitest";
import { DbError } from "../src/errors";

it("recovers from a typed error by its tag even when a clean-up after it dies", async () => {
  const program = Effect.fail(new DbError({ message: "Database request failed" })).pipe(
    Effect.ensuring(Effect.die(new Error("clean-up failed"))),
    Effect.catchTag("DbError", () => Effect.succeed("recovered")),
  );
  expect(await Effect.runPromise(program)).toBe("recovered");
});
