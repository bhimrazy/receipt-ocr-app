/**
 * Idempotent uploads against real Postgres and S3 (RustFS locally). Skipped unless INTEGRATION=1; see
 * receipts.int.test.ts for how to run.
 */
import {
  eq,
  jobs,
  member,
  ocrCalls,
  ocrRounds,
  organization,
  receipts,
  sql,
  user,
} from "@receipt-ocr/db";
import { receiptObjectKey } from "@receipt-ocr/storage";
import { Cause, Effect, Exit, ManagedRuntime } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { ingestIdempotent, purgeReceiptFiles } from "../src/pipeline";
import { ReceiptRepo } from "../src/repository";
import { Db, Storage } from "../src/services";
import { ensurePersonalWorkspace } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const runExit = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromiseExit(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));

const tag = `idem-${Date.now()}`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(tag)]);
const limits = { perMinute: 1000, perDay: 1000 };

async function createUser(name: string) {
  const id = `${tag}-${name}`;
  await db((d) =>
    d.insert(user).values({ id, name, email: `${id}@example.com`, emailVerified: true }),
  );
  const orgId = await run(ensurePersonalWorkspace({ id, name, email: `${id}@example.com` }));
  if (!orgId) throw new Error("no workspace");
  return { userId: id, organizationId: orgId, role: "owner" };
}

describe.skipIf(!enabled)("idempotent uploads against Postgres + S3", () => {
  const newId = () => crypto.randomUUID();
  let a: Awaited<ReturnType<typeof createUser>>;
  let a2: Awaited<ReturnType<typeof createUser>>;
  let b: Awaited<ReturnType<typeof createUser>>;
  const owners: { organizationId: string }[] = [];

  const ingest = (scope: typeof a, receiptId: string) =>
    run(ingestIdempotent({ scope, fileName: "r.jpg", body: JPEG, limits, receiptId }));
  const rowsFor = (id: string) =>
    db(async (d) => ({
      receipts: (await d.select({ id: receipts.id }).from(receipts).where(eq(receipts.id, id)))
        .length,
      rounds: (
        await d.select({ id: ocrRounds.id }).from(ocrRounds).where(eq(ocrRounds.receiptId, id))
      ).length,
      jobs: (await d.select({ id: jobs.id }).from(jobs).where(eq(jobs.receiptId, id))).length,
    }));
  const stored = (key: string) =>
    run(Effect.flatMap(Storage, (s) => s.get(key))).then(
      () => true,
      () => false,
    );

  beforeAll(async () => {
    a = await createUser("alice");
    b = await createUser("bob");
    // The same user in a second workspace.
    const second = await db(async (d) => {
      const [org] = await d
        .insert(organization)
        .values({
          id: crypto.randomUUID(),
          name: "Second",
          slug: `${tag}-second`,
          createdAt: new Date(),
        })
        .returning();
      await d.insert(member).values({
        id: crypto.randomUUID(),
        organizationId: org!.id,
        userId: a.userId,
        role: "owner",
        createdAt: new Date(),
      });
      return org!.id;
    });
    a2 = { ...a, organizationId: second };
    owners.push(a, b, a2);
  });

  afterAll(async () => {
    for (const owner of owners)
      await run(purgeReceiptFiles({ organizationId: owner.organizationId }));
    await db(async (d) => {
      await d.delete(ocrCalls).where(sql`${ocrCalls.userId} like ${`${tag}%`}`);
      await d.delete(ocrRounds).where(sql`${ocrRounds.userId} like ${`${tag}%`}`);
      await d.delete(jobs).where(sql`${jobs.userId} like ${`${tag}%`}`);
      await d.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
      await d.delete(user).where(sql`${user.id} like ${`${tag}%`}`);
    });
    await runtime.dispose();
  });

  it("uses the client's id as the receipt id and in the object key", async () => {
    const id = newId();
    const made = await ingest(a, id);
    expect(!made.replayed && made.receipt.id).toBe(id);
    expect(!made.replayed && made.receipt.imageObjectKey).toContain(id);
  });

  it("replays a retry: the same receipt, one row, one round, one job, one object", async () => {
    const id = newId();
    const first = await ingest(a, id);
    const again = await ingest(a, id);
    expect(again).toMatchObject({ replayed: true, receiptId: id, jobId: null });
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
    expect(!first.replayed && (await stored(first.receipt.imageObjectKey!))).toBe(true);
  });

  it("replays a receipt that has since completed, and one that failed, without a new round", async () => {
    const id = newId();
    await ingest(a, id);
    for (const status of ["completed", "failed"] as const) {
      await db((d) => d.update(receipts).set({ status }).where(eq(receipts.id, id)));
      expect(await ingest(a, id)).toMatchObject({ replayed: true, status });
    }
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
  });

  it("answers a conflict for the same id from another user or workspace, and touches nothing", async () => {
    const id = newId();
    const first = await ingest(a, id);
    const key = !first.replayed ? first.receipt.imageObjectKey! : "";
    for (const other of [b, a2]) {
      const exit = await runExit(
        ingestIdempotent({ scope: other, fileName: "x.jpg", body: JPEG, limits, receiptId: id }),
      );
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ _tag: "Conflict" });
      // Nothing in the answer says whose receipt it is, or where.
      expect(JSON.stringify(exit)).not.toContain(a.userId);
      expect(JSON.stringify(exit)).not.toContain(a.organizationId);
    }
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
    expect(await stored(key)).toBe(true);
    // The receipt is still the first user's, in the first workspace.
    expect(await run(Effect.flatMap(ReceiptRepo, (r) => r.get(id, b)))).toBeNull();
    expect((await run(Effect.flatMap(ReceiptRepo, (r) => r.get(id, a))))?.id).toBe(id);
  });

  it("two parallel requests with one id make one receipt and one round; the other replays", async () => {
    const id = newId();
    const results = await Promise.all(Array.from({ length: 5 }, () => ingest(a, id)));
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(results.filter((r) => r.replayed)).toHaveLength(4);
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
    const winner = results.find((r) => !r.replayed);
    expect(winner && !winner.replayed && (await stored(winner.receipt.imageObjectKey!))).toBe(true);
  });

  it("two users racing for one id: one receipt, one Conflict, and the loser's object is removed", async () => {
    const id = newId();
    const exits = await Promise.all(
      [a, b].map((scope) =>
        runExit(ingestIdempotent({ scope, fileName: "r.jpg", body: JPEG, limits, receiptId: id })),
      ),
    );
    expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
    const lost = exits.findIndex(Exit.isFailure);
    const loser = [a, b][lost]!;
    expect(Cause.squash((exits[lost] as Exit.Failure<unknown, unknown>).cause)).toMatchObject({
      _tag: "Conflict",
    });
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
    expect(await stored(receiptObjectKey(loser.userId, id, "image/jpeg"))).toBe(false);
  });

  it("charges quota once: a retry succeeds when the user is at the limit", async () => {
    const c = await createUser("carol");
    owners.push(c);
    const tight = { perMinute: 1000, perDay: 1 };
    const id = newId();
    const first = await run(
      ingestIdempotent({ scope: c, fileName: "r.jpg", body: JPEG, limits: tight, receiptId: id }),
    );
    expect(first.replayed).toBe(false);
    // A new id is refused: the day's one scan is used.
    const refused = await runExit(
      ingestIdempotent({
        scope: c,
        fileName: "r.jpg",
        body: JPEG,
        limits: tight,
        receiptId: newId(),
      }),
    );
    expect(Exit.isFailure(refused)).toBe(true);
    // The retry is answered, not refused for quota, and doesn't count again.
    expect(
      await run(
        ingestIdempotent({ scope: c, fileName: "r.jpg", body: JPEG, limits: tight, receiptId: id }),
      ),
    ).toMatchObject({ replayed: true, receiptId: id });
    expect(await rowsFor(id)).toEqual({ receipts: 1, rounds: 1, jobs: 1 });
  });
});
