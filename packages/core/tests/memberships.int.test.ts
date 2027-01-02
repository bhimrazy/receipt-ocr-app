/**
 * `listMemberships` and `pickMembership` against real Postgres: the active workspace is resolved
 * through `member`, never trusted from the session. Skipped unless INTEGRATION=1.
 */
import { member, organization, sql, user } from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { Db } from "../src/services";
import { ensurePersonalWorkspace, listMemberships, pickMembership } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));

const tag = `memberships-${Date.now()}`;

async function createUser(name: string) {
  const id = `${tag}-${name}`;
  await db((d) =>
    d.insert(user).values({ id, name, email: `${id}@example.com`, emailVerified: true }),
  );
  const organizationId = await run(
    ensurePersonalWorkspace({ id, name, email: `${id}@example.com` }),
  );
  if (!organizationId) throw new Error("no workspace");
  return { userId: id, organizationId };
}

const join = (organizationId: string, userId: string, role: string) =>
  db((d) =>
    d.insert(member).values({
      id: `${tag}-${userId}-${organizationId}`.slice(0, 120),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    }),
  );

const leave = (organizationId: string, userId: string) =>
  db((d) =>
    d
      .delete(member)
      .where(sql`${member.organizationId} = ${organizationId} and ${member.userId} = ${userId}`),
  );

describe.skipIf(!enabled)("memberships against Postgres", () => {
  let a: Awaited<ReturnType<typeof createUser>>;
  let b: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    a = await createUser("alice");
    b = await createUser("bob");
  });

  afterAll(async () => {
    await db(async (d) => {
      await d.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
      await d.delete(user).where(sql`${user.id} like ${`${tag}%`}`);
    });
    await runtime.dispose();
  });

  it("a removed member with a stale active workspace falls back to their own", async () => {
    await join(a.organizationId, b.userId, "member");
    const joined = await run(listMemberships(b.userId));
    expect(pickMembership(joined, a.organizationId)?.id).toBe(a.organizationId);

    await leave(a.organizationId, b.userId);
    const after = await run(listMemberships(b.userId));
    expect(after.map((m) => m.id)).toEqual([b.organizationId]);
    expect(pickMembership(after, a.organizationId)?.id).toBe(b.organizationId);
  });

  it("returns the caller's role in each workspace, oldest membership first", async () => {
    await join(a.organizationId, b.userId, "admin");
    try {
      const rows = await run(listMemberships(b.userId));
      expect(rows.map((m) => [m.id, m.role])).toEqual([
        [b.organizationId, "owner"],
        [a.organizationId, "admin"],
      ]);
      expect(pickMembership(rows, a.organizationId)?.role).toBe("admin");
    } finally {
      await leave(a.organizationId, b.userId);
    }
  });

  it("marks a workspace shared only once a second member joins", async () => {
    const shared = async (userId: string, organizationId: string) =>
      (await run(listMemberships(userId))).find((m) => m.id === organizationId)?.shared;
    expect(await shared(a.userId, a.organizationId)).toBe(false);
    await join(a.organizationId, b.userId, "member");
    try {
      expect(await shared(a.userId, a.organizationId)).toBe(true);
      expect(await shared(b.userId, a.organizationId)).toBe(true);
      expect(await shared(b.userId, b.organizationId)).toBe(false);
    } finally {
      await leave(a.organizationId, b.userId);
    }
    expect(await shared(a.userId, a.organizationId)).toBe(false);
  });

  it("makes one new workspace for someone who left their last, however many requests ask", async () => {
    // Their old workspace lives on with someone else in it, and keeps the id-based slug.
    const c = await createUser("carol");
    await join(c.organizationId, a.userId, "owner");
    await leave(c.organizationId, c.userId);
    const user = { id: c.userId, name: "carol", email: `${c.userId}@example.com` };
    const made = await Promise.all([1, 2, 3].map(() => run(ensurePersonalWorkspace(user))));
    const ids = made.filter((id) => id !== null);
    expect(ids).toHaveLength(1);
    const memberships = await run(listMemberships(c.userId));
    expect(memberships.map((m) => m.id)).toEqual(ids);
  });

  it("is empty for a user in no workspace", async () => {
    expect(await run(listMemberships(`${tag}-nobody`))).toEqual([]);
    expect(pickMembership([], "anything")).toBeNull();
  });
});
