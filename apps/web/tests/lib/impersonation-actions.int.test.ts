/** "Stop" on the impersonation banner, against real Better Auth and Postgres. */
import { adminAuditLog, createDb, eq, inArray, session, sql, user } from "@receipt-ocr/db";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/log";

const request = { headers: new Headers() };
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}));

const audit = { fails: false };
vi.mock("@receipt-ocr/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@receipt-ocr/core")>();
  return {
    ...core,
    recordAudit: (...args: Parameters<typeof core.recordAudit>) =>
      audit.fails ? Effect.fail(new Error("no database")) : core.recordAudit(...args),
  };
});

const tag = `int-stopimp-${Date.now()}`;
type Person = { id: string; email: string; cookie: string };

const cookiesOf = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => !c.endsWith("="));

describe("stopImpersonatingAction", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let stop: typeof import("@/lib/impersonation-actions").stopImpersonatingAction;
  let admin: Person;
  let customer: Person;

  async function signUp(name: string): Promise<Person> {
    const email = `${tag}-${name}@example.com`;
    const { headers, response } = await auth.api.signUpEmail({
      body: { email, password: "int-password-123", name },
      returnHeaders: true,
    });
    return { id: response.user.id, email, cookie: cookiesOf(headers).join("; ") };
  }

  /** The cookies an admin's browser holds while signed in as the customer. */
  async function impersonate() {
    const { headers } = await auth.api.impersonateUser({
      headers: new Headers({ cookie: admin.cookie }),
      body: { userId: customer.id },
      returnHeaders: true,
    });
    return cookiesOf(headers);
  }
  const as = (cookies: string[]) => {
    request.headers = new Headers({
      cookie: cookies.join("; "),
      "x-forwarded-for": "203.0.113.7",
    });
  };

  const impersonations = () =>
    db.select({ id: session.id }).from(session).where(eq(session.impersonatedBy, admin.id));
  const sessionsOf = (person: Person) =>
    db.select({ id: session.id }).from(session).where(eq(session.userId, person.id));
  const audits = () =>
    db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, customer.id));
  const backToCustomer = () => ({
    digest: expect.stringContaining(`;/admin/users/${customer.id};`),
  });

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
    ({ stopImpersonatingAction: stop } = await import("@/lib/impersonation-actions"));
    admin = await signUp("admin");
    customer = await signUp("customer");
    await db
      .update(user)
      .set({ role: "admin", twoFactorEnabled: true })
      .where(eq(user.id, admin.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));
  }, 60_000);

  beforeEach(async () => {
    audit.fails = false;
    await db.delete(session).where(eq(session.impersonatedBy, admin.id));
    await db.delete(adminAuditLog).where(eq(adminAuditLog.targetId, customer.id));
  });

  afterAll(async () => {
    const ids = [admin.id, customer.id];
    await db.delete(adminAuditLog).where(eq(adminAuditLog.targetId, customer.id));
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id in (${admin.id}, ${customer.id}))`,
    );
    await db.delete(user).where(inArray(user.id, ids));
  });

  it("refuses someone who isn't impersonating, and ends nothing", async () => {
    await impersonate();
    for (const cookie of ["", customer.cookie, admin.cookie]) {
      as([cookie]);
      expect(await stop()).toEqual({ ok: false, error: expect.any(String) });
    }
    expect(await impersonations()).toHaveLength(1);
    expect(await sessionsOf(admin)).toHaveLength(1);
    expect(await audits()).toEqual([]);
  });

  it("ends it, records it against the admin and returns to the customer's admin page", async () => {
    as(await impersonate());
    await expect(stop()).rejects.toMatchObject(backToCustomer());
    expect(await impersonations()).toEqual([]);
    expect(await sessionsOf(customer)).toHaveLength(1);
    expect(await audits()).toEqual([
      expect.objectContaining({
        actorId: admin.id,
        actorEmail: admin.email,
        action: "user.impersonate_stop",
        targetType: "user",
        targetLabel: customer.email,
        ip: "203.0.113.7",
      }),
    ]);
  });

  it("still ends it when the audit row can't be written, and logs that", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    as(await impersonate());
    audit.fails = true;
    await expect(stop()).rejects.toMatchObject(backToCustomer());
    expect(await impersonations()).toEqual([]);
    expect(await audits()).toEqual([]);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: "admin.audit_failed", action: "user.impersonate_stop" }),
    );
    error.mockRestore();
  });

  it("records nothing when it couldn't be ended", async () => {
    // Without the cookie that remembers the admin's own session there is nothing to go back to.
    as((await impersonate()).filter((cookie) => !cookie.includes("admin_session")));
    await expect(stop()).rejects.toMatchObject({ statusCode: 500 });
    expect(await impersonations()).toHaveLength(1);
    expect(await audits()).toEqual([]);
  });
});
