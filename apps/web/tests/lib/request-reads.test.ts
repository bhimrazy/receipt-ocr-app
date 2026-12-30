import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// A stand-in for React's per-request cache: one memo table per wrapped function, cleared to
// start a new request.
const memo: Map<string, unknown>[] = [];
vi.mock("react", () => ({
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const calls = new Map<string, unknown>();
    memo.push(calls);
    return (...args: A): R => {
      const key = JSON.stringify(args);
      if (!calls.has(key)) calls.set(key, fn(...args));
      return calls.get(key) as R;
    };
  },
}));

let memberRows: { id: string; name: string; role: string; shared: boolean }[] = [];
const selects = vi.fn();

const session = {
  user: { id: "u_1", email: "a@example.test" },
  session: { activeOrganizationId: "org_2" as string | null },
};
vi.mock("@/lib/auth", () => ({
  authEnabled: true,
  auth: { api: { getSession: async () => session } },
}));
vi.mock("@/lib/env", () => ({ authEnv: { databaseUrl: "postgres://test" } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/step-up-check", () => ({ loadAdminAccess: vi.fn() }));
vi.mock("@/lib/plan-limits", () => ({ getAccountPlan: vi.fn(), getPlanTable: vi.fn() }));
vi.mock("@/lib/log", () => ({ errorFields: () => ({}), logger: { error: vi.fn() } }));

const heal = vi.fn();
let impersonationOk = true;
const signals = vi.fn();
vi.mock("@receipt-ocr/core", async () => {
  const { Effect } = await import("effect");
  return {
    listMemberships: () =>
      Effect.sync(() => {
        selects();
        return memberRows;
      }),
    ensurePersonalWorkspace: () => Effect.promise(async () => heal()),
    pickMembership: (rows: { id: string }[], preferred?: string | null) =>
      rows.find((m) => m.id === preferred) ?? rows[0] ?? null,
    loadSecuritySignals: () => Effect.promise(async () => signals()),
    impersonationAllowed: () => Effect.succeed(impersonationOk),
    securityPromptDue: (s: { passkeys: number; scanned: number }) =>
      s.passkeys === 0 && s.scanned >= 5,
  };
});
vi.mock("@/lib/runtime", async () => {
  const { Effect } = await import("effect");
  return { runtime: { runPromise: (effect: never) => Effect.runPromise(effect) } };
});

const { getActiveScope } = await import("@/lib/session");
const { isSharedWorkspace, listWorkspaces } = await import("@/lib/workspaces");
const { getSecuritySignals } = await import("@/lib/security-prompt");

beforeEach(() => {
  selects.mockClear();
  heal.mockReset();
  signals.mockReset();
  for (const calls of memo) calls.clear();
  session.session.activeOrganizationId = "org_2";
  delete (session.session as { impersonatedBy?: string }).impersonatedBy;
  impersonationOk = true;
  memberRows = [
    { id: "org_1", name: "Personal", role: "owner", shared: false },
    { id: "org_2", name: "Team", role: "admin", shared: true },
  ];
});

describe("a signed-in render reads memberships once", () => {
  it("serves the scope, the switcher list and the shared check from one query", async () => {
    const scope = await getActiveScope();
    const list = await listWorkspaces();
    const shared = await Promise.all([isSharedWorkspace("org_2"), isSharedWorkspace("org_1")]);
    expect(selects).toHaveBeenCalledTimes(1);
    expect(scope).toEqual({ organizationId: "org_2", userId: "u_1", role: "admin" });
    expect(list).toEqual([
      { id: "org_1", name: "Personal", role: "owner" },
      { id: "org_2", name: "Team", role: "admin" },
    ]);
    expect(shared).toEqual([true, false]);
  });

  it("says a workspace the user isn't in is not shared", async () => {
    expect(await isSharedWorkspace("org_elsewhere")).toBe(false);
  });

  it("carries the admin's id when an admin is signed in as the user", async () => {
    (session.session as { impersonatedBy?: string }).impersonatedBy = "admin_1";
    expect(await getActiveScope()).toMatchObject({
      organizationId: "org_2",
      impersonatedBy: "admin_1",
    });
  });

  it("marks a platform admin, but not an admin of the workspace", async () => {
    (session.user as { role?: string }).role = "admin";
    expect(await getActiveScope()).toMatchObject({ platformAdmin: true });
    delete (session.user as { role?: string }).role;
    const workspaceAdmin = await getActiveScope({ ...session } as never);
    expect(workspaceAdmin?.role).toBe("admin");
    expect(workspaceAdmin).not.toHaveProperty("platformAdmin");
  });

  it("treats a refused impersonation session as signed out", async () => {
    (session.session as { impersonatedBy?: string }).impersonatedBy = "admin_1";
    impersonationOk = false;
    expect(await getActiveScope()).toBeNull();
    expect(selects).not.toHaveBeenCalled();
  });

  it("falls back to the oldest membership when the preferred workspace is gone", async () => {
    session.session.activeOrganizationId = "org_gone";
    expect(await getActiveScope()).toMatchObject({ organizationId: "org_1", role: "owner" });
  });

  it("creates the personal workspace for a user with none, then reads again", async () => {
    const created = [{ id: "org_new", name: "Personal", role: "owner", shared: false }];
    memberRows = [];
    heal.mockImplementation(async () => {
      memberRows = created;
      return "org_new";
    });
    expect(await getActiveScope()).toMatchObject({ organizationId: "org_new" });
    expect(heal).toHaveBeenCalledTimes(1);
    expect(selects).toHaveBeenCalledTimes(2);
  });

  it("reads again when a concurrent request created the workspace first", async () => {
    heal.mockImplementation(async () => {
      memberRows = [{ id: "org_new", name: "Personal", role: "owner", shared: false }];
      return null;
    });
    memberRows = [];
    expect(await getActiveScope()).toMatchObject({ organizationId: "org_new" });
  });

  it("has no scope when no workspace exists after the attempt", async () => {
    memberRows = [];
    heal.mockResolvedValue(null);
    expect(await getActiveScope()).toBeNull();
  });

  it("uses a session it is given instead of reading its own", async () => {
    expect(await getActiveScope(null)).toMatchObject({ organizationId: "org_2" });
    const other = {
      user: { id: "u_9", email: "b@example.test" },
      session: { activeOrganizationId: null },
    };
    expect(await getActiveScope(other as never)).toMatchObject({ userId: "u_9" });
  });
});

describe("passkeys are counted once per request", () => {
  it("shares one read between the nudge and the card", async () => {
    signals.mockResolvedValue({ passkeys: 0, scanned: 5 });
    await Promise.all([getSecuritySignals("u_1"), getSecuritySignals("u_1")]);
    expect(signals).toHaveBeenCalledTimes(1);
  });
});
