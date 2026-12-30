/**
 * Better Auth's limiter on real Postgres: a key has one row, shared by requests that arrive together. Skipped
 * unless INTEGRATION=1.
 */
import { createDb, eq, rateLimit, sql } from "@receipt-ocr/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authRateLimitRules } from "@/lib/auth-rate-limit";

const enabled = process.env.INTEGRATION === "1";
vi.mock("server-only", () => ({}));

const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const { max } = authRateLimitRules["/sign-in/email"];
// Over the limit. Every insert waits at once on the pool the app shares (10 connections), with room for the lock
// and the poll below.
const REQUESTS = max + 1;
const octet = () => Math.floor(Math.random() * 254) + 1;

describe.skipIf(!enabled)("one row per rate-limit key", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  const ip = `10.${octet()}.${octet()}.${octet()}`;
  const key = `${ip}|/sign-in/email`;

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
  }, 60_000);

  afterAll(async () => {
    await db.delete(rateLimit).where(eq(rateLimit.key, key));
  });

  it("counts requests that arrive together on one row, up to the limit", async () => {
    const signIn = (i: number) =>
      auth.handler(
        new Request(`${origin}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin, "x-forwarded-for": ip },
          body: JSON.stringify({
            email: `int-first-${i}-${ip}@example.com`,
            password: "not-it-1234",
          }),
        }),
      );

    // The lock lets reads through and holds inserts, so the requests go on together once all have arrived.
    let sent: Promise<Response[]> | undefined;
    await db.transaction(async (tx) => {
      await tx.execute(sql`lock table rate_limit in share row exclusive mode`);
      sent = Promise.all(Array.from({ length: REQUESTS }, (_, i) => signIn(i)));
      await vi.waitFor(
        async () => {
          const { rows } = await db.execute<{ waiting: number }>(
            sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike 'insert into "rate_limit"%'`,
          );
          expect(rows[0]!.waiting).toBe(REQUESTS);
        },
        { timeout: 8_000, interval: 50 },
      );
    });

    const statuses = (await sent!).map((res) => res.status);
    expect(statuses.filter((status) => status === 429)).toHaveLength(REQUESTS - max);
    expect(statuses.filter((status) => status === 401)).toHaveLength(max);
    const rows = await db.select().from(rateLimit).where(eq(rateLimit.key, key));
    expect(rows).toMatchObject([{ key, count: max }]);
  }, 30_000);
});
