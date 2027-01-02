/**
 * The admin second-factor gate on Better Auth's admin endpoints, through the HTTP handler, against
 * real Postgres. ADMIN_MFA_ENFORCE is on here, as in production. Skipped unless INTEGRATION=1.
 */
import { createDb, eq, session, sql, user } from "@receipt-ocr/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ADMIN_PANEL_ONLY } from "@/lib/admin-http";
import { cheapPasswords } from "../cheap-passwords";

const enabled = process.env.INTEGRATION === "1";
const tag = `int-admingate-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const sessionCookie = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => c?.includes("session_token="))
    .join("; ");

describe.skipIf(!enabled)("admin endpoints need a proved second factor", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  const created: string[] = [];

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so it is set before the first import.
    vi.stubEnv("ADMIN_MFA_ENFORCE", "true");
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const id of created) {
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
      );
      await db.delete(user).where(eq(user.id, id));
    }
  });

  async function newUser(name: string) {
    const email = `${tag}-${name}@example.com`;
    const res = await auth.api.signUpEmail({
      body: { email, password, name },
      returnHeaders: true,
    });
    created.push(res.response.user.id);
    return { id: res.response.user.id, cookie: sessionCookie(res.headers) };
  }

  const call = (cookie: string, path: string, body?: unknown) =>
    auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );

  const adminCalls = (targetId: string) =>
    [
      ["/admin/list-users?limit=5"],
      [`/admin/get-user?id=${targetId}`],
      ["/admin/list-user-sessions", { userId: targetId }],
      ["/admin/has-permission", { permissions: { user: ["list"] } }],
    ] as const;

  it("refuses every admin endpoint until the session proves a factor, then allows it", async () => {
    const admin = await newUser("admin");
    const target = await newUser("target");
    await db.update(user).set({ role: "admin" }).where(eq(user.id, admin.id));

    // No factor enrolled, then enrolled but not proved by this password session.
    for (const enrolled of [false, true]) {
      await db.update(user).set({ twoFactorEnabled: enrolled }).where(eq(user.id, admin.id));
      for (const [path, body] of adminCalls(target.id)) {
        const res = await call(admin.cookie, path, body);
        expect(res.status, path).toBe(403);
        expect(((await res.json()) as { code?: string }).code, path).toBe("ADMIN_VERIFY_REQUIRED");
      }
    }

    // A passed TOTP check this session (two-factor.int.test.ts covers passing one for real).
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));
    for (const [path, body] of adminCalls(target.id)) {
      expect((await call(admin.cookie, path, body)).status, path).toBe(200);
    }
  });

  it("never sends session tokens to the browser, while server calls keep them", async () => {
    const admin = await newUser("admin-tokens");
    const target = await newUser("target-tokens");
    await db
      .update(user)
      .set({ role: "admin", twoFactorEnabled: true })
      .where(eq(user.id, admin.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));

    const res = await call(admin.cookie, "/admin/list-user-sessions", { userId: target.id });
    const listed = (await res.json()) as { sessions: Record<string, unknown>[] };
    expect(listed.sessions.length).toBeGreaterThan(0);
    for (const s of listed.sessions) {
      expect(s.id).toBeTruthy();
      expect(s).not.toHaveProperty("token");
    }

    const direct = await auth.api.listUserSessions({
      body: { userId: target.id },
      headers: new Headers({ cookie: admin.cookie }),
    });
    expect(direct.sessions[0]?.token).toBeTruthy();
  });

  it("leaves non-admin users to the endpoint itself", async () => {
    const member = await newUser("member");
    const res = await call(member.cookie, "/admin/list-users");
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).not.toBe("ADMIN_VERIFY_REQUIRED");
  });

  async function provedAdmin(name: string) {
    const admin = await newUser(name);
    await db
      .update(user)
      .set({ role: "admin", twoFactorEnabled: true })
      .where(eq(user.id, admin.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));
    return admin;
  }

  it("refuses admin writes over HTTP even with a proved factor, so only the panel can make them", async () => {
    const admin = await provedAdmin("admin-http");
    const target = await newUser("target-http");
    const writes = [
      ["/admin/set-role", { userId: target.id, role: "admin" }],
      ["/admin/ban-user", { userId: target.id }],
      ["/admin/remove-user", { userId: target.id }],
      ["/admin/update-user", { userId: target.id, data: { name: "changed" } }],
      ["/admin/set-user-password", { userId: target.id, newPassword: `${password}-x` }],
      ["/admin/create-user", { email: `${tag}-made@example.com`, password, name: "Made" }],
      ["/admin/impersonate-user", { userId: target.id }],
      ["/admin/stop-impersonating", {}],
    ] as const;
    for (const [path, body] of writes) {
      const res = await call(admin.cookie, path, body);
      expect(res.status, path).toBe(403);
      expect(((await res.json()) as { code?: string }).code, path).toBe(ADMIN_PANEL_ONLY);
    }
    const [row] = await db
      .select({ role: user.role, banned: user.banned, name: user.name })
      .from(user)
      .where(eq(user.id, target.id));
    expect(row).toEqual({ role: "user", banned: false, name: "target-http" });
    expect(
      await db
        .select()
        .from(user)
        .where(eq(user.email, `${tag}-made@example.com`)),
    ).toEqual([]);
  });

  it("lets the panel's in-process calls start and end an impersonation", async () => {
    const admin = await provedAdmin("admin-impersonate");
    const target = await newUser("target-impersonate");
    const started = await auth.api.impersonateUser({
      body: { userId: target.id },
      headers: new Headers({ cookie: admin.cookie }),
      returnHeaders: true,
    });
    expect(started.response.user.id).toBe(target.id);
    // The impersonation session plus the signed cookie that remembers the admin's own session.
    const cookies = started.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => !c.endsWith("="))
      .join("; ");
    const stopped = await auth.api.stopImpersonating({ headers: new Headers({ cookie: cookies }) });
    expect(stopped.user.id).toBe(admin.id);
  });

  it("refuses an in-process admin call whose userId is not a string", async () => {
    const admin = await provedAdmin("admin-array");
    const target = await newUser("target-array");
    const headers = new Headers({ cookie: admin.cookie });
    for (const userId of [[target.id], { id: target.id }]) {
      const banned = await auth.api
        .banUser({ body: { userId: userId as unknown as string }, headers })
        .catch((error: unknown) => error);
      expect(banned).toMatchObject({ statusCode: 400 });
    }
    const [row] = await db.select({ banned: user.banned }).from(user).where(eq(user.id, target.id));
    expect(row?.banned).toBe(false);
  });

  it("refuses an in-process edit or password change aimed at another admin", async () => {
    const admin = await provedAdmin("admin-peer-a");
    const peer = await newUser("admin-peer-b");
    await db.update(user).set({ role: "admin" }).where(eq(user.id, peer.id));
    const headers = new Headers({ cookie: admin.cookie });
    const edit = await auth.api
      .adminUpdateUser({ body: { userId: peer.id, data: { role: "user" } }, headers })
      .catch((error: unknown) => error);
    expect(edit).toMatchObject({ statusCode: 403 });
    const reset = await auth.api
      .setUserPassword({ body: { userId: peer.id, newPassword: `${password}-x` }, headers })
      .catch((error: unknown) => error);
    expect(reset).toMatchObject({ statusCode: 403 });
  });

  it("gates the same roles the admin plugin treats as admin", async () => {
    const { ADMIN_ROLES } = await import("@/lib/step-up-paths");
    const plugin = auth.options.plugins?.find((p) => p.id === "admin") as
      { options?: { adminRoles?: string[] } } | undefined;
    expect(plugin?.options?.adminRoles).toEqual([...ADMIN_ROLES]);
  });
});
