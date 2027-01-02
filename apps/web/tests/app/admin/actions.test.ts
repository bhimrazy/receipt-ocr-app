import { APIError } from "better-auth/api";
import { Cause, Exit } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const runPromiseExit = vi.fn();
const authApi = new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
  get: (target, name: string) => (target[name] ??= vi.fn()),
});

const requireAdmin = vi.fn();
vi.mock("@/lib/session", () => ({ requireAdmin }));
const requireStepUp = vi.fn();
vi.mock("@/lib/step-up-check", async () => {
  const real = await vi.importActual<Record<string, unknown>>("@/lib/step-up-check");
  return { ...real, requireStepUp };
});
vi.mock("@/lib/runtime", () => ({ runtime: { runPromiseExit } }));
const recordAudit = vi.fn();
vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  recordAudit,
}));
vi.mock("@/lib/auth", () => ({ auth: { api: authApi } }));
vi.mock("@/lib/http", () => ({ clientIp: () => null }));
vi.mock("@/lib/log", async () => ({
  logger: { info: vi.fn(), error: vi.fn() },
  errorFields: (await import("@receipt-ocr/core/telemetry")).errorFields,
}));
const sendTestEmail = vi.fn();
vi.mock("@/lib/test-email", () => ({ sendTestEmail }));
vi.mock("@/lib/plan-limits", () => ({ revalidatePlanCopy: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { verificationSend } = await import("@/lib/email-limits");
const actions = await import("@/app/admin/actions");

const calls: [string, () => Promise<unknown>][] = [
  ["setRoleAction", () => actions.setRoleAction({ userId: "u", role: "admin" })],
  ["setPlanAction", () => actions.setPlanAction({ userId: "u", plan: "pro" })],
  ["banUserAction", () => actions.banUserAction({ userId: "u", reason: "spam", days: 7 })],
  ["unbanUserAction", () => actions.unbanUserAction({ userId: "u" })],
  [
    "resetTwoFactorAction",
    () => actions.resetTwoFactorAction({ userId: "u", reason: "lost phone, ticket 42" }),
  ],
  ["revokeUserSessionsAction", () => actions.revokeUserSessionsAction({ userId: "u" })],
  [
    "revokeUserSessionAction",
    () => actions.revokeUserSessionAction({ userId: "u", sessionId: "s" }),
  ],
  ["resendVerificationAction", () => actions.resendVerificationAction({ userId: "u" })],
  ["deleteUserAction", () => actions.deleteUserAction({ userId: "u", confirm: "u@x.com" })],
  [
    "impersonateUserAction",
    () => actions.impersonateUserAction({ userId: "u", reason: "support ticket 42" }),
  ],
  [
    "setMemberRoleAction",
    () => actions.setMemberRoleAction({ organizationId: "o", memberId: "m", role: "owner" }),
  ],
  ["removeMemberAction", () => actions.removeMemberAction({ organizationId: "o", memberId: "m" })],
  [
    "cancelInvitationAction",
    () => actions.cancelInvitationAction({ organizationId: "o", invitationId: "i" }),
  ],
  [
    "deleteWorkspaceAction",
    () => actions.deleteWorkspaceAction({ organizationId: "o", confirm: "Acme" }),
  ],
  [
    "setSupportStatusAction",
    () =>
      actions.setSupportStatusAction({
        messageId: "00000000-0000-4000-8000-000000000000",
        status: "closed",
      }),
  ],
  ["savePlansAction", () => actions.savePlansAction({})],
  ["saveOcrAction", () => actions.saveOcrAction({})],
  ["saveOriginalsAction", () => actions.saveOriginalsAction({ keep: "off" })],
  ["checkConnectionsAction", () => actions.checkConnectionsAction()],
  ["checkChainProvidersAction", () => actions.checkChainProvidersAction({})],
  ["sendTestEmailAction", () => actions.sendTestEmailAction()],
  ["setBackupScheduleAction", () => actions.setBackupScheduleAction({ enabled: true })],
  ["requestBackupNowAction", () => actions.requestBackupNowAction()],
  [
    "downloadBackupAction",
    () => actions.downloadBackupAction({ id: "0f9e8d7c-1111-4222-8333-444455556666" }),
  ],
  [
    "deleteBackupAction",
    () => actions.deleteBackupAction({ id: "0f9e8d7c-1111-4222-8333-444455556666" }),
  ],
];

/** Read-only checks; everything else is a mutation and needs a fresh step-up. */
const READS = new Set([
  "checkConnectionsAction",
  "checkChainProvidersAction",
  "sendTestEmailAction",
]);

beforeEach(() => {
  requireStepUp.mockReset().mockResolvedValue(undefined);
  runPromiseExit.mockReset();
  for (const fn of Object.values(authApi)) fn.mockReset();
  // What next/navigation's notFound() throws for a signed-in non-admin.
  requireAdmin.mockRejectedValue(new Error(NOT_FOUND));
});

describe("admin server actions for a non-admin", () => {
  it("covers every exported action", () => {
    const exported = Object.entries(actions)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name);
    expect(calls.map(([name]) => name).sort()).toEqual(exported.sort());
  });

  it.each(calls)("%s 404s before reading or changing anything", async (_name, call) => {
    await expect(call()).rejects.toThrow(NOT_FOUND);
    expect(runPromiseExit).not.toHaveBeenCalled();
    for (const fn of Object.values(authApi)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("admin server actions for an admin", () => {
  const adminTarget = { id: "u", email: "other-admin@x.com", role: "admin", emailVerified: true };

  beforeEach(() => {
    requireAdmin.mockResolvedValue({ user: { id: "me", email: "me@x.com", role: "admin" } });
  });

  it.each([
    ["ban", () => actions.banUserAction({ userId: "u", reason: "spam", days: 7 })],
    ["delete", () => actions.deleteUserAction({ userId: "u", confirm: adminTarget.email })],
  ])("refuses to %s another admin until they are demoted", async (_verb, call) => {
    runPromiseExit.mockResolvedValue(Exit.succeed(adminTarget));
    const result = await call();
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(/Remove their admin role first/),
    });
    expect(runPromiseExit).toHaveBeenCalledTimes(1); // the target lookup only
    for (const fn of Object.values(authApi)) expect(fn).not.toHaveBeenCalled();
  });

  it("says when the hourly limit held back a verification email, and records it", async () => {
    runPromiseExit.mockResolvedValue(
      Exit.succeed({ id: "u", email: "u@x.com", role: "user", emailVerified: false }),
    );
    recordAudit.mockReset();
    const resend = () => actions.resendVerificationAction({ userId: "u" });
    authApi.sendVerificationEmail!.mockResolvedValue({ status: true });
    expect(await resend()).toEqual({ ok: true });
    expect(recordAudit).toHaveBeenCalledTimes(1);

    authApi.sendVerificationEmail!.mockImplementation(async () => {
      verificationSend.getStore()!.suppressed = true;
      return { status: true };
    });
    expect(await resend()).toEqual({ ok: false, error: expect.stringMatching(/^Not sent: /) });
    expect(recordAudit).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "user.verification_resend_failed" }),
    );
  });

  it("refuses to demote the last admin, and demotes when another remains", async () => {
    runPromiseExit.mockResolvedValueOnce(Exit.succeed(adminTarget));
    runPromiseExit.mockResolvedValueOnce(Exit.succeed(0));
    expect(await actions.setRoleAction({ userId: "u", role: "user" })).toEqual({
      ok: false,
      error: expect.stringMatching(/last admin/),
    });
    expect(runPromiseExit).toHaveBeenCalledTimes(2); // lookup and count, no audit row
    expect(authApi.setRole).not.toHaveBeenCalled();

    runPromiseExit.mockReset();
    runPromiseExit
      .mockResolvedValueOnce(Exit.succeed(adminTarget))
      .mockResolvedValueOnce(Exit.succeed(1))
      .mockResolvedValue(Exit.succeed(undefined));
    expect(await actions.setRoleAction({ userId: "u", role: "user" })).toEqual({ ok: true });
    expect(authApi.setRole).toHaveBeenCalledTimes(1);
  });

  it("writes the audit row before a Better Auth change, and a failure row when it fails", async () => {
    const order: string[] = [];
    runPromiseExit.mockImplementation(async () => {
      order.push(runPromiseExit.mock.calls.length === 1 ? "lookup" : "audit");
      return Exit.succeed({ ...adminTarget, role: "user" });
    });
    authApi.setRole!.mockImplementation(async () => {
      order.push("setRole");
      throw new Error("adapter down");
    });
    const result = await actions.setRoleAction({ userId: "u", role: "admin" });
    expect(result).toEqual({ ok: false, error: expect.any(String) });
    expect(order).toEqual(["lookup", "audit", "setRole", "audit"]);
  });

  it("records why a change failed without the text of a database error", async () => {
    runPromiseExit.mockResolvedValue(Exit.succeed({ ...adminTarget, role: "user" }));
    const failedWith = async (error: unknown) => {
      recordAudit.mockReset();
      authApi.setRole!.mockRejectedValueOnce(error);
      await actions.setRoleAction({ userId: "u", role: "admin" });
      return recordAudit.mock.lastCall![0];
    };
    const query = Object.assign(new Error("Failed query: ... params: a@example.com"), {
      cause: Object.assign(new Error("duplicate key"), { code: "23505" }),
    });
    expect(await failedWith(query)).toMatchObject({
      action: "user.role_failed",
      metadata: { from: "user", to: "admin", error: "Error 23505" },
    });
    // The same query failing inside a core effect.
    const { logger } = await import("@/lib/log");
    runPromiseExit.mockResolvedValue(
      Exit.failCause(
        Cause.fail({ _tag: "DbError", message: "params: a@example.com", cause: query }),
      ),
    );
    await actions.setRoleAction({ userId: "u", role: "admin" });
    expect(vi.mocked(logger.error).mock.lastCall![0]).toMatchObject({
      event: "admin.action_failed",
      error: { code: "23505" },
    });
    runPromiseExit.mockResolvedValue(Exit.succeed({ ...adminTarget, role: "user" }));
    const refused = new APIError("BAD_REQUEST", { message: "This user can't be changed." });
    expect(await failedWith(refused)).toMatchObject({
      metadata: { error: "This user can't be changed." },
    });
  });

  it("refuses an unknown support status without touching the database", async () => {
    const result = await actions.setSupportStatusAction({
      messageId: "00000000-0000-4000-8000-000000000000",
      status: "deleted",
    });
    expect(result).toEqual({ ok: false, error: expect.any(String) });
    expect(runPromiseExit).not.toHaveBeenCalled();
  });

  it("shows a missing support message as a plain error", async () => {
    const { NotFound } = await import("@receipt-ocr/core");
    runPromiseExit.mockResolvedValue(
      Exit.fail(new NotFound({ message: "That message no longer exists." })),
    );
    const result = await actions.setSupportStatusAction({
      messageId: "00000000-0000-4000-8000-000000000000",
      status: "open",
    });
    expect(result).toEqual({ ok: false, error: "That message no longer exists." });
  });
});

describe("admin mutations without a fresh step-up", () => {
  beforeEach(async () => {
    const { StepUpRequiredError } = await import("@/lib/step-up-check");
    requireAdmin.mockResolvedValue({
      session: { id: "s" },
      user: { id: "me", email: "me@x.com", role: "admin" },
    });
    requireStepUp.mockImplementation(async (_session, action) => {
      throw new StepUpRequiredError(action, "required");
    });
  });

  it.each(calls.filter(([name]) => !READS.has(name)))(
    "%s asks for step-up before reading or changing anything",
    async (_name, call) => {
      expect(await call()).toEqual({
        ok: false,
        error: expect.any(String),
        code: "STEP_UP_REQUIRED",
        action: expect.stringMatching(/^admin\./),
      });
      expect(requireStepUp).toHaveBeenCalledWith(
        expect.objectContaining({ session: { id: "s" } }),
        expect.stringMatching(/^admin\./),
      );
      expect(runPromiseExit).not.toHaveBeenCalled();
      for (const fn of Object.values(authApi)) expect(fn).not.toHaveBeenCalled();
    },
  );
});

describe("connection checks for an admin", () => {
  beforeEach(() => {
    sendTestEmail.mockReset();
    requireAdmin.mockResolvedValue({ user: { id: "me", email: "me@x.com", role: "admin" } });
  });

  it("tells a rate-limited admin to wait instead of running the checks", async () => {
    runPromiseExit.mockResolvedValue(Exit.succeed({ limited: true, retryAfterSeconds: 12 }));
    expect(await actions.checkConnectionsAction()).toEqual({
      ok: false,
      error: expect.stringContaining("12 seconds"),
    });
  });

  it("returns the rows from a run", async () => {
    const rows = [{ id: "storage", label: "File storage", status: "ok", latencyMs: 5, hint: "" }];
    runPromiseExit.mockResolvedValue(Exit.succeed(rows));
    expect(await actions.checkConnectionsAction()).toEqual({ ok: true, rows });
  });

  it("sends the test email only to the signed-in admin, then records the outcome", async () => {
    runPromiseExit.mockResolvedValue(Exit.succeed({ allowed: true, retryAfterSeconds: 1 }));
    sendTestEmail.mockResolvedValue("sent");
    expect(await actions.sendTestEmailAction()).toEqual({ ok: true, outcome: "sent" });
    expect(sendTestEmail).toHaveBeenCalledExactlyOnceWith("me@x.com");
    expect(runPromiseExit).toHaveBeenCalledTimes(2); // limiter, then audit
  });

  it("does not send when the hourly limit is used up", async () => {
    runPromiseExit.mockResolvedValue(Exit.succeed({ allowed: false, retryAfterSeconds: 1800 }));
    const result = await actions.sendTestEmailAction();
    expect(result).toEqual({ ok: false, error: expect.stringContaining("30 minutes") });
    expect(sendTestEmail).not.toHaveBeenCalled();
  });
});
