import { Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { StorageError } from "../src/errors";
import { keepOriginal, type OriginalEdit } from "../src/originals";
import { Db, Storage } from "../src/services";
import { Settings } from "../src/settings";

/** A JPEG that says it is 1200 x 1600. */
const PHOTO = new Uint8Array([
  ...[0xff, 0xd8],
  ...[0xff, 0xc0, 0x00, 0x0b, 0x08, 0x06, 0x40, 0x04, 0xb0, 0x01, 0x01, 0x11, 0x00],
  ...[0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00],
  ...[0xff, 0xd9],
]);
const edit: OriginalEdit = {
  corners: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ],
  rotation: 0,
  filter: "original",
  cropSource: "none",
  seen: true,
};

describe("an original the store takes too long over", () => {
  it("is aborted before it is deleted, and gets no row", async () => {
    const log: string[] = [];
    let queries = 0;
    const storage = Layer.succeed(Storage, {
      put: () =>
        Effect.tryPromise({
          try: (signal) =>
            new Promise<void>(() => signal.addEventListener("abort", () => log.push("abort"))),
          catch: (cause) => new StorageError({ message: "put", cause }),
        }),
      remove: (keys: readonly string[]) =>
        Effect.sync(() => void log.push(`remove ${keys.length}`)),
    } as unknown as Storage["Service"]);
    const settings = Layer.succeed(Settings, {
      originals: Effect.succeed({ keep: "everyone" }),
    } as unknown as Settings["Service"]);
    // Only the lookup before the upload may run: the receipt is there, without an original.
    const db = Layer.succeed(Db, {
      client: {},
      use: () =>
        Effect.sync(() => {
          queries += 1;
          return [{ original: null }];
        }),
    } as unknown as Db["Service"]);

    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          keepOriginal({
            receiptId: "00000000-0000-4000-8000-0000000000b1",
            scope: { userId: "u", organizationId: "o", role: "owner" },
            body: PHOTO,
            edit,
          }),
        );
        yield* TestClock.adjust("21 seconds");
        return yield* Fiber.await(fiber);
      }).pipe(
        Effect.provide(Layer.mergeAll(storage, settings, db)),
        Effect.provide(TestClock.layer()),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("StorageError");
    expect(log).toEqual(["abort", "remove 1"]);
    expect(queries).toBe(1);
  });
});
