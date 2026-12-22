/**
 * Runs the hook inside a real Better Auth instance (memory adapter, admin plugin) to pin the
 * signal it relies on: the HTTP router passes `request` to hooks, `auth.api.*` with only headers
 * does not. lib/auth.ts wiring is covered against Postgres in admin-gate.int.test.ts.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { beforeAll, describe, expect, it } from "vitest";
import { ADMIN_PANEL_ONLY, refuseAdminWriteOverHttp } from "@/lib/admin-http";

const origin = "http://localhost:3000";
const store: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const seen: { path: string; hasRequest: boolean }[] = [];

const auth = betterAuth({
  baseURL: origin,
  secret: "test-secret-for-admin-http-0000000000000000",
  database: memoryAdapter(store),
  emailAndPassword: { enabled: true },
  rateLimit: { enabled: false },
  plugins: [admin()],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      seen.push({ path: ctx.path, hasRequest: ctx.request !== undefined });
      refuseAdminWriteOverHttp(ctx);
    }),
  },
});

async function signUp(name: string) {
  const res = await auth.api.signUpEmail({
    body: { email: `${name}@example.com`, password: "admin-http-password-1", name },
    returnHeaders: true,
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { id: res.response.user.id, cookie };
}

const http = (cookie: string, path: string, body?: unknown) =>
  auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie, origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

describe("admin endpoints over HTTP", () => {
  let adminUser: { id: string; cookie: string };
  let target: { id: string; cookie: string };

  beforeAll(async () => {
    adminUser = await signUp("admin");
    target = await signUp("target");
    const row = store.user!.find((u) => u.id === adminUser.id)!;
    row.role = "admin";
  });

  it("gives hooks a request over HTTP and none for auth.api with headers", async () => {
    seen.length = 0;
    await http(adminUser.cookie, "/admin/list-users?limit=5");
    await auth.api.listUsers({ query: {}, headers: new Headers({ cookie: adminUser.cookie }) });
    expect(seen).toEqual([
      { path: "/admin/list-users", hasRequest: true },
      { path: "/admin/list-users", hasRequest: false },
    ]);
  });

  it("refuses every write, including unknown admin paths, over HTTP", async () => {
    const writes: [string, unknown][] = [
      ["/admin/set-role", { userId: target.id, role: "admin" }],
      ["/admin/ban-user", { userId: target.id }],
      ["/admin/remove-user", { userId: target.id }],
      ["/admin/update-user", { userId: target.id, data: { name: "x" } }],
      ["/admin/set-user-password", { userId: target.id, newPassword: "another-password-1" }],
      ["/admin/create-user", { email: "new@example.com", password: "new-password-12", name: "N" }],
      ["/admin/impersonate-user", { userId: target.id }],
      ["/admin/stop-impersonating", {}],
      ["/admin/revoke-user-sessions", { userId: target.id }],
    ];
    for (const [path, body] of writes) {
      const res = await http(adminUser.cookie, path, body);
      expect(res.status, path).toBe(403);
      expect(((await res.json()) as { code?: string }).code, path).toBe(ADMIN_PANEL_ONLY);
    }
    expect(store.user!.find((u) => u.id === target.id)?.role).toBe("user");
    expect(store.user!.some((u) => u.email === "new@example.com")).toBe(false);
  });

  it("keeps the read endpoints open over HTTP", async () => {
    expect((await http(adminUser.cookie, "/admin/list-users?limit=5")).status).toBe(200);
    expect((await http(adminUser.cookie, `/admin/get-user?id=${target.id}`)).status).toBe(200);
  });

  it("lets an in-process call with the admin's headers through", async () => {
    await auth.api.setRole({
      body: { userId: target.id, role: "admin" },
      headers: new Headers({ cookie: adminUser.cookie }),
    });
    expect(store.user!.find((u) => u.id === target.id)?.role).toBe("admin");
  });

  it("refuses a request without a session too, so nothing reaches the plugin", async () => {
    const res = await http("", "/admin/set-role", { userId: target.id, role: "user" });
    expect(res.status).toBe(403);
  });
});

describe("refuseAdminWriteOverHttp", () => {
  const request = new Request(`${origin}/api/auth/x`);

  it("ignores paths outside the admin plugin", () => {
    expect(() => refuseAdminWriteOverHttp({ path: "/sign-out", request })).not.toThrow();
  });
});
