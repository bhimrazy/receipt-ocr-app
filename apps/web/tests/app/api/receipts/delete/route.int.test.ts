/**
 * Deleting many receipts, at once or over a day, through the real step-up check, against Postgres and Better Auth. Skipped
 * unless INTEGRATION=1 (see lib/auth.int.test.ts for the setup).
 */
import {
  appRateLimits,
  count,
  createDb,
  eq,
  member,
  organization,
  receipts,
  session,
  sql,
  user,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];
const request = { headers: new Headers() };

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));

const email = `int-bulk-delete-${Date.now()}@example.com`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

describe.skipIf(!enabled)("deleting many receipts", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let organizationId: string;
  let userId: string;

  beforeAll(async () => {
    const { auth } = await import("@/lib/auth");
    const signUp = await auth.api.signUpEmail({
      body: { email, password: "int-password-123", name: "Bulk" },
      returnHeaders: true,
    });
    const cookie = signUp.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => c.includes("session_token=") && !c.endsWith("="))
      .join("; ");
    request.headers = new Headers({ cookie });
    userId = signUp.response.user.id;
    const { getActiveScope } = await import("@/lib/session");
    organizationId = (await getActiveScope())!.organizationId;
  }, 60_000);

  beforeEach(async () => {
    await db.delete(appRateLimits).where(eq(appRateLimits.key, `receipt-delete:${userId}`));
    await db.delete(receipts).where(eq(receipts.organizationId, organizationId));
    await db
      .update(session)
      .set({ stepUpAt: null, stepUpMethod: null })
      .where(eq(session.userId, userId));
  });

  afterAll(async () => {
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id = ${userId})`,
    );
    await db.delete(user).where(eq(user.id, userId));
  });

  const seed = async (n: number) =>
    (
      await db
        .insert(receipts)
        .values(
          Array.from({ length: n }, (_, i) => ({
            organizationId,
            userId,
            merchant: `Shop ${i}`,
            status: "completed" as const,
          })),
        )
        .returning({ id: receipts.id })
    ).map((row) => row.id);

  const left = async () =>
    (
      await db
        .select({ n: count() })
        .from(receipts)
        .where(eq(receipts.organizationId, organizationId))
    )[0]!.n;

  async function remove(target: { ids: string[] } | { filter: string; expected: number }) {
    const { POST } = await import("@/app/api/receipts/delete/route");
    const res = await POST(
      new Request(`${origin}/api/receipts/delete`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ organizationId, ...target }),
      }),
    );
    return { status: res.status, body: await res.json() };
  }

  async function removeOne(id: string) {
    const { DELETE } = await import("@/app/api/receipts/[id]/route");
    const res = await DELETE(
      new Request(`${origin}/api/receipts/${id}`, { method: "DELETE", headers: { origin } }),
      { params: Promise.resolve({ id }) },
    );
    return { status: res.status, body: await res.json() };
  }

  /** Deletes `ids` a page at a time. */
  async function removePages(ids: string[]) {
    for (let i = 0; i < ids.length; i += 25) {
      expect((await remove({ ids: ids.slice(i, i + 25) })).status).toBe(200);
    }
  }

  const setStepUp = (at: Date, method = "email") =>
    db
      .update(session)
      .set({ stepUpAt: at, stepUpMethod: method })
      .where(eq(session.userId, userId));

  const REFUSED = { status: 403, body: expect.objectContaining({ code: "STEP_UP_REQUIRED" }) };

  it("deletes nothing until the emailed code is confirmed, then deletes them all", async () => {
    const ids = await seed(30);
    expect(await remove({ filter: "", expected: 30 })).toEqual(REFUSED);
    expect(await remove({ ids })).toEqual(REFUSED);
    expect(await left()).toBe(30);

    const actions = await import("@/lib/step-up-actions");
    const action = "receipts.delete_all";
    expect(await actions.sendStepUpCodeAction({ action })).toEqual({ ok: true });
    const code = sent.at(-1)!.text.match(/\b\d{6}\b/)![0];
    expect(await actions.verifyStepUpAction({ action, method: "email", code })).toEqual({
      ok: true,
    });
    expect(await remove({ filter: "", expected: 30 })).toEqual({
      status: 200,
      body: { deleted: 30, skipped: 0, notFound: 0 },
    });
    expect(await left()).toBe(0);
  });

  it("asks again once the check is older than 10 minutes", async () => {
    await seed(30);
    await setStepUp(new Date(Date.now() - 11 * 60 * 1000));
    expect(await remove({ filter: "", expected: 30 })).toEqual(REFUSED);
    expect(await left()).toBe(30);
  });

  it("deletes a page of 25 without a check", async () => {
    const ids = await seed(30);
    expect(await remove({ ids: ids.slice(0, 25) })).toMatchObject({
      status: 200,
      body: { deleted: 25 },
    });
  });

  it("a small count for a filter that matches more deletes nothing", async () => {
    await seed(30);
    expect((await remove({ filter: "", expected: 25 })).status).toBe(409);
    expect(await left()).toBe(30);
  });

  it("deletes nothing when the matches changed while the person confirmed", async () => {
    await seed(30);
    expect(await remove({ filter: "", expected: 30 })).toEqual(REFUSED);
    await seed(1);
    await setStepUp(new Date());
    expect((await remove({ filter: "", expected: 30 })).status).toBe(409);
    expect(await left()).toBe(31);
  });

  describe("over a day", () => {
    it("asks past 100 from the list and the receipt page together, once, then starts again", async () => {
      const ids = await seed(230);
      await removePages(ids.slice(0, 90));
      for (const id of ids.slice(90, 100)) expect((await removeOne(id)).status).toBe(200);

      expect(await removeOne(ids[100]!)).toEqual(REFUSED);
      expect(await remove({ ids: [ids[100]!] })).toEqual(REFUSED);
      expect(await left()).toBe(130);

      await setStepUp(new Date());
      expect((await removeOne(ids[100]!)).status).toBe(200);
      // Long after the check, the next hundred don't ask.
      await setStepUp(new Date(Date.now() - 11 * 60 * 1000));
      await removePages(ids.slice(101, 201));
      expect(await removeOne(ids[201]!)).toEqual(REFUSED);
      expect(await left()).toBe(29);
    });

    it("never lets parallel deletes past 100 together", async () => {
      const ids = await seed(140);
      const calls = [
        ...Array.from({ length: 12 }, (_, i) => remove({ ids: ids.slice(i * 10, i * 10 + 10) })),
        ...ids.slice(120).map(removeOne),
      ];
      const statuses = (await Promise.all(calls)).map((result) => result.status);
      expect(statuses.every((status) => status === 200 || status === 403)).toBe(true);
      // A ten is refused only when fewer than ten are left of the hundred.
      const deleted = 140 - (await left());
      expect(deleted).toBeLessThanOrEqual(100);
      expect(deleted).toBeGreaterThan(90);
    });

    it("counts only receipts that were deleted", async () => {
      const ids = await seed(101);
      await removePages(ids.slice(0, 75));
      const gone = Array.from({ length: 25 }, () => crypto.randomUUID());
      expect((await remove({ ids: gone })).body).toMatchObject({ deleted: 0, notFound: 25 });
      expect((await removeOne(gone[0]!)).status).toBe(404);
      expect((await remove({ filter: "", expected: 25 })).status).toBe(409);
      await removePages(ids.slice(75, 99));

      // 99 so far: two more would pass 100, and asking for them uses nothing up.
      expect(await remove({ ids: ids.slice(99) })).toEqual(REFUSED);
      expect((await removeOne(ids[99]!)).status).toBe(200);
      expect(await removeOne(ids[100]!)).toEqual(REFUSED);
    });

    it("counts a person's workspaces together, and each person on their own", async () => {
      await removePages(await seed(100));
      const first = organizationId;
      const { ensurePersonalWorkspace, deleteReceipt } = await import("@receipt-ocr/core");
      const { runtime } = await import("@/lib/runtime");
      const other = { id: `${userId}-other`, name: "Other", email: `other-${email}` };
      await db.insert(user).values({ ...other, emailVerified: true });
      organizationId = (await runtime.runPromise(ensurePersonalWorkspace(other)))!;
      try {
        await db.insert(member).values({
          id: crypto.randomUUID(),
          organizationId,
          userId,
          role: "admin",
          createdAt: new Date(),
        });
        await db
          .update(session)
          .set({ activeOrganizationId: organizationId })
          .where(eq(session.userId, userId));
        const [id] = await seed(1);
        expect(await removeOne(id!)).toEqual(REFUSED);

        const scope = { organizationId, userId: other.id, role: "owner" };
        await runtime.runPromise(deleteReceipt({ receiptId: id!, scope }));
        expect(await left()).toBe(0);
      } finally {
        await db.delete(organization).where(eq(organization.id, organizationId));
        await db.delete(user).where(eq(user.id, other.id));
        organizationId = first;
        await db
          .update(session)
          .set({ activeOrganizationId: first })
          .where(eq(session.userId, userId));
      }
    });

    it("starts again a day after the first delete counted", async () => {
      const ids = await seed(102);
      await removePages(ids.slice(0, 100));
      const started = (ms: number) =>
        db
          .update(appRateLimits)
          .set({ windowStart: Date.now() - ms })
          .where(eq(appRateLimits.key, `receipt-delete:${userId}`));
      const day = 24 * 60 * 60 * 1000;
      await started(day - 60_000);
      expect(await removeOne(ids[100]!)).toEqual(REFUSED);
      await started(day);
      await removePages(ids.slice(100));
      expect(await left()).toBe(0);
    });

    it("deletes nothing when the total can't be read", async () => {
      const ids = await seed(2);
      const fn = `delete_total_down_${Date.now()}`;
      await db.execute(
        sql.raw(`create function ${fn}() returns trigger language plpgsql as $$
          begin if new.key = 'receipt-delete:${userId}' then raise exception 'down'; end if; return new; end $$`),
      );
      try {
        await db.execute(
          sql.raw(
            `create trigger ${fn} before insert or update on app_rate_limits for each row execute function ${fn}()`,
          ),
        );
        const failed = { status: 500, body: { error: "Something went wrong. Try again." } };
        expect(await remove({ ids })).toEqual(failed);
        expect(await removeOne(ids[0]!)).toEqual(failed);
        expect(await left()).toBe(2);
      } finally {
        await db.execute(sql.raw(`drop function ${fn}() cascade`));
      }
      expect((await remove({ ids })).status).toBe(200);
    });
  });
});
