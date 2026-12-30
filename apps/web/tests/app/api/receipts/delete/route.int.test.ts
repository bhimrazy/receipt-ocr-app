/**
 * Deleting many receipts through the real step-up check, against Postgres and Better Auth. Skipped
 * unless INTEGRATION=1 (see lib/auth.int.test.ts for the setup).
 */
import { count, createDb, eq, receipts, session, sql, user } from "@receipt-ocr/db";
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

describe.skipIf(!enabled)("POST /api/receipts/delete with many receipts", () => {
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
});
