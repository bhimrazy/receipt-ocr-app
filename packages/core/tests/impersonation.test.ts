import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  IMPERSONATION_SECONDS,
  impersonationAllowed,
  impersonationEndsAt,
} from "../src/impersonation";

const HOUR = IMPERSONATION_SECONDS * 1000;
const created = new Date("2026-12-22T10:00:00Z");

describe("impersonationEndsAt", () => {
  it("caps a refresh at an hour after the session was created", () => {
    const slid = { createdAt: created, expiresAt: new Date(created.getTime() + 7 * 24 * HOUR) };
    expect(impersonationEndsAt(slid)).toEqual(new Date(created.getTime() + HOUR));
  });

  it("never extends an expiry already inside the hour", () => {
    const short = { createdAt: created, expiresAt: new Date(created.getTime() + HOUR / 2) };
    expect(impersonationEndsAt(short)).toEqual(short.expiresAt);
  });
});

describe("impersonationAllowed without a database read", () => {
  // Neither case needs the Db service, so the Effect runs with none provided.
  const run = (effect: ReturnType<typeof impersonationAllowed>) =>
    Effect.runPromise(effect as Effect.Effect<boolean>);

  it("passes an ordinary session", async () => {
    expect(await run(impersonationAllowed({ createdAt: created, expiresAt: created }))).toBe(true);
  });

  it("refuses an impersonation session past its hour", async () => {
    const row = {
      impersonatedBy: "admin-1",
      createdAt: created,
      expiresAt: new Date(created.getTime() + 7 * 24 * HOUR),
    };
    expect(await run(impersonationAllowed(row, new Date(created.getTime() + HOUR)))).toBe(false);
  });
});
