/**
 * One Free allowance per workspace owner, against real Postgres: from the workspace's plan row
 * through the quota gate to the ledger, as an upload does it (without the file). Skipped unless
 * INTEGRATION=1.
 */
import { randomUUID } from "node:crypto";
import {
  eq,
  inArray,
  jobs,
  member,
  ocrRounds,
  organization,
  receipts,
  sql,
  user,
} from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import {
  allowanceKeys,
  AppLayer,
  checkQuota,
  countUsage,
  deleteWorkspace,
  ensurePersonalWorkspace,
  prepareUserDeletion,
  quotaGate,
  quotaLimits,
  ReceiptRepo,
  usageWindow,
  workspacePlan,
  type AppServices,
} from "../src/index";
import { clearAllowanceKeys } from "../src/retention";
import { Db } from "../src/services";
import { lockQuota } from "../src/usage";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
type Client = Parameters<Parameters<typeof Db.Service.use>[0]>[0];
const db = <A>(f: (d: Client) => Promise<A>) => run(Effect.flatMap(Db, ({ use }) => use(f)));

const tag = `allow-${Date.now()}`;
const SECRET = "allowance-test-secret";
const receiptIds: string[] = [];

type Scope = { userId: string; organizationId: string; role: string };

async function createUser(name: string, email = `${tag}-${name}@example.com`): Promise<Scope> {
  const id = `${tag}-${name}`;
  await db((d) => d.insert(user).values({ id, name, email, emailVerified: true }));
  const organizationId = await run(ensurePersonalWorkspace({ id, name, email }));
  if (!organizationId) throw new Error("no workspace");
  return { userId: id, organizationId, role: "owner" };
}

async function createWorkspace(name: string) {
  const id = `${tag}-${name}-org`;
  await db((d) => d.insert(organization).values({ id, name, slug: id }));
  return id;
}

async function addMember(organizationId: string, userId: string, role = "member"): Promise<Scope> {
  await db((d) => d.insert(member).values({ id: randomUUID(), organizationId, userId, role }));
  return { organizationId, userId, role };
}

async function deleteAccount(userId: string) {
  await run(prepareUserDeletion(userId));
  await db((d) => d.delete(user).where(eq(user.id, userId)));
}

/** The limits a route reads for the workspace: 50 a month on Free, with the other limits out of the way. */
const limitsOf = async (organizationId: string, secrets = [SECRET]) => {
  const { plan, policy, ownerEmail } = await run(workspacePlan(organizationId));
  const month = { ...policy, receiptsPerDay: 100, receiptsPerMinute: 100, poolPerDay: null };
  return quotaLimits(plan, month, allowanceKeys(secrets, ownerEmail));
};

const usage = async (scope: Scope, secrets?: string[]) => {
  const { used, allowed, elsewhere } = await run(
    checkQuota(scope, await limitsOf(scope.organizationId, secrets)),
  );
  return { used, allowed, elsewhere };
};

async function upload(scope: Scope, secrets?: string[]) {
  const id = randomUUID();
  receiptIds.push(id);
  const limits = await limitsOf(scope.organizationId, secrets);
  const result = await run(
    Effect.flatMap(quotaGate(limits), (gate) =>
      Effect.flatMap(ReceiptRepo, (repo) =>
        repo.insert(
          {
            id,
            scope,
            fileName: "r.jpg",
            imageObjectKey: `${tag}/${id}`,
            fileBytes: 1,
            fileMeta: { contentType: "image/jpeg" },
          },
          gate,
        ),
      ),
    ),
  );
  return { id, kind: result.kind };
}

/** `n` rounds by the owner, keyed as uploads key them; one made just now counts as in flight. */
async function seed(scope: Scope, n: number, at = new Date()) {
  const ids = Array.from({ length: n }, () => randomUUID());
  receiptIds.push(...ids);
  const [allowanceKey] = (await limitsOf(scope.organizationId)).allowanceKeys!;
  await db((d) =>
    d.insert(ocrRounds).values(
      ids.map((receiptId) => ({
        receiptId,
        organizationId: scope.organizationId,
        userId: scope.userId,
        round: 1,
        allowanceKey,
        createdAt: at,
      })),
    ),
  );
  return ids;
}

const keysOf = (ids: string[]) =>
  db((d) =>
    d
      .select({ key: ocrRounds.allowanceKey })
      .from(ocrRounds)
      .where(inArray(ocrRounds.receiptId, ids))
      .orderBy(ocrRounds.round)
      .then((rows) => rows.map((r) => r.key)),
  );

describe.skipIf(!enabled)("one Free allowance per workspace owner", () => {
  afterAll(async () => {
    await db(async (d) => {
      await d.delete(jobs).where(inArray(jobs.receiptId, receiptIds));
      await d.delete(ocrRounds).where(inArray(ocrRounds.receiptId, receiptIds));
      await d.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
      await d.delete(user).where(sql`${user.id} like ${`${tag}%`}`);
    });
    await runtime.dispose();
  });

  it("keeps the count when an account is deleted and the same address signs up again", async () => {
    const email = `${tag}-back@example.com`;
    const first = await createUser("first", email);
    const mate = await addMember(first.organizationId, (await createUser("first-mate")).userId);
    expect((await upload(first)).kind).toBe("inserted");
    expect((await upload(mate)).kind).toBe("inserted");
    expect(await usage(first)).toEqual({ used: 2, allowed: true, elsewhere: false });
    await db((d) => d.delete(member).where(eq(member.userId, mate.userId)));
    await deleteAccount(first.userId);

    const second = await createUser("second", email);
    expect(await usage(second)).toEqual({ used: 2, allowed: true, elsewhere: true });
    expect((await upload(second)).kind).toBe("inserted");
    expect((await usage(second)).used).toBe(3);
  });

  it("shares one allowance between two addresses of a mailbox, and admits one of two uploads for the last scan", async () => {
    const box = tag.replace("-", "");
    const a = await createUser("alias-a", `${box}@gmail.com`);
    const b = await createUser("alias-b", `${box.replace("allow", "al.low")}+x@googlemail.com`);
    await seed(a, 49);
    expect(await usage(b)).toEqual({ used: 49, allowed: true, elsewhere: true });
    const kinds = await Promise.all([a, b].map((s) => upload(s).then((u) => u.kind)));
    expect(kinds.sort()).toEqual(["inserted", "quota"]);
    expect(await usage(a)).toMatchObject({ used: 50, allowed: false });
    expect(await usage(b)).toEqual({ used: 50, allowed: false, elsewhere: true });
  });

  it("an upload to one workspace waits for an uncommitted one to the owner's other", async () => {
    const a = await createUser("wait");
    const b = await addMember(await createWorkspace("wait-b"), a.userId, "owner");
    const mate = await addMember(b.organizationId, (await createUser("wait-mate")).userId);
    const [allowanceKey] = (await limitsOf(a.organizationId)).allowanceKeys!;
    await seed(a, 49);
    let waiting!: Promise<{ kind: string }>;
    await db((d) =>
      d.transaction(async (tx) => {
        await lockQuota(tx, a, true, allowanceKey);
        const receiptId = randomUUID();
        receiptIds.push(receiptId);
        await tx.insert(ocrRounds).values({ ...a, receiptId, round: 1, allowanceKey });
        // Another user and workspace, so only the owner's allowance lock can hold it back.
        waiting = upload(mate);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }),
    );
    expect((await waiting).kind).toBe("quota");
  });

  it("shares one allowance between an owner's two Free workspaces, whoever uploads", async () => {
    const owner = await createUser("two");
    const second = await addMember(await createWorkspace("two-b"), owner.userId, "owner");
    const mate = await addMember(second.organizationId, (await createUser("two-mate")).userId);
    await upload(owner);
    await upload(mate);
    expect(await usage(owner)).toEqual({ used: 2, allowed: true, elsewhere: true });
    expect(await usage(second)).toEqual({ used: 2, allowed: true, elsewhere: true });
  });

  it("a member's scans leave their own workspace's allowance alone", async () => {
    const host = await createUser("host");
    const guest = await createUser("guest");
    const inHost = await addMember(host.organizationId, guest.userId);
    // Another owner who joined later doesn't change whose allowance it is.
    await db((d) =>
      d.update(member).set({ role: "owner" }).where(eq(member.organizationId, host.organizationId)),
    );
    await upload(inHost);
    expect((await usage(host)).used).toBe(1);
    expect(await usage(guest)).toEqual({ used: 0, allowed: true, elsewhere: false });
  });

  it("a member's scans in a workspace since deleted count for its owner only", async () => {
    const owner = await createUser("gone");
    const doomed = await createWorkspace("gone-b");
    await addMember(doomed, owner.userId, "owner");
    const guest = await createUser("gone-guest");
    await upload(await addMember(doomed, guest.userId));
    await run(deleteWorkspace(doomed));
    expect(await usage(guest)).toEqual({ used: 0, allowed: true, elsewhere: false });
    expect(await usage(owner)).toEqual({ used: 1, allowed: true, elsewhere: true });
  });

  it("says whether today's scans were elsewhere apart from the month's", async () => {
    const a = await createUser("today");
    const b = await addMember(await createWorkspace("today-b"), a.userId, "owner");
    await seed(a, 1, new Date(Date.now() - 60_000));
    await seed(b, 1);
    const limits = await limitsOf(b.organizationId);
    const [{ allowanceKeys: keys }, now] = [limits, Date.now()];
    // The day starts between the two scans.
    const window = {
      ...usageWindow(new Date(now), false, limits),
      dayStart: new Date(now - 30_000),
      monthStart: new Date(now - 90_000),
      allowanceKeys: keys!,
    };
    expect(await db((d) => countUsage(d, b, window))).toMatchObject({
      day: 1,
      month: 2,
      elsewhere: { day: false, month: true },
    });
    expect((await db((d) => countUsage(d, a, window))).elsewhere).toEqual({
      day: true,
      month: true,
    });
  });

  it("Pro rounds carry no key and never count toward Free", async () => {
    const owner = await createUser("pro");
    await db((d) => d.update(user).set({ plan: "pro" }).where(eq(user.id, owner.userId)));
    const { id, kind } = await upload(owner);
    expect(kind).toBe("inserted");
    expect(await keysOf([id])).toEqual([null]);
    expect((await usage(owner)).used).toBe(1);
    await db((d) => d.update(user).set({ plan: "free" }).where(eq(user.id, owner.userId)));
    expect((await usage(owner)).used).toBe(0);
  });

  it("an upload and its retry are both recorded under the owner's key", async () => {
    const owner = await createUser("retry");
    const mate = await addMember(owner.organizationId, (await createUser("retry-mate")).userId);
    const { id } = await upload(mate);
    await db((d) => d.update(receipts).set({ status: "failed" }).where(eq(receipts.id, id)));
    const limits = await limitsOf(owner.organizationId);
    const claim = await run(
      Effect.flatMap(quotaGate(limits), (gate) =>
        Effect.flatMap(ReceiptRepo, (repo) => repo.claimRetry(id, owner, gate)),
      ),
    );
    expect(claim).toMatchObject({ kind: "claimed", round: 2 });
    const key = allowanceKeys([SECRET], `${tag}-retry@example.com`)[0];
    expect(await keysOf([id])).toEqual([key, key]);
  });

  it("keeps the count across a secret rotation", async () => {
    const email = `${tag}-rotate@example.com`;
    const first = await createUser("rotate", email);
    await upload(first);
    await deleteAccount(first.userId);
    const second = await createUser("rotated", email);
    const rotated = ["new-secret", SECRET];
    expect((await usage(second, rotated)).used).toBe(1);
    const { id } = await upload(second, rotated);
    expect(await keysOf([id])).toEqual([allowanceKeys(["new-secret"], email)[0]]);
    expect((await usage(second, rotated)).used).toBe(2);
  });

  it("the purge clears keys past 32 days, in batches, and keeps the rest", async () => {
    const owner = await createUser("purge");
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const old = await seed(owner, 3, daysAgo(33));
    const recent = await seed(owner, 2, daysAgo(31));
    expect(await run(clearAllowanceKeys(2))).toBe(2);
    expect(await run(clearAllowanceKeys(2))).toBe(1);
    expect(await run(clearAllowanceKeys(2))).toBe(0);
    expect(await keysOf(old)).toEqual([null, null, null]);
    expect(await keysOf(recent)).toEqual([expect.any(String), expect.any(String)]);
  });
});
