/**
 * With ADMIN_MFA_ENFORCE=false (the emergency off switch), admin endpoints answer an admin session
 * that hasn't proved a factor. Through the HTTP handler, against real Postgres. Skipped unless
 * INTEGRATION=1.
 */
import { createDb, eq, sql, user } from "@receipt-ocr/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const tag = `int-admingate-off-${Date.now()}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

describe.skipIf(!enabled)("admin endpoints with the second-factor gate switched off", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  const created: string[] = [];

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so it is set before the first import.
    vi.stubEnv("ADMIN_MFA_ENFORCE", "false");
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

  it("answers an admin with no factor", async () => {
    const res = await auth.api.signUpEmail({
      body: { email: `${tag}@example.com`, password: "int-password-123", name: "Admin" },
      returnHeaders: true,
    });
    created.push(res.response.user.id);
    await db.update(user).set({ role: "admin" }).where(eq(user.id, res.response.user.id));
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => c.includes("session_token="))
      .join("; ");
    const listed = await auth.handler(
      new Request(`${origin}/api/auth/admin/list-users?limit=5`, { headers: { cookie, origin } }),
    );
    expect(listed.status).toBe(200);
  });
});
