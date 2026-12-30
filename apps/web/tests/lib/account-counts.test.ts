import { APIError } from "better-auth/api";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runPromise = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise } }));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logger: { error: logError, info: vi.fn(), emit: vi.fn() },
}));
vi.mock("@/lib/http", async (importOriginal) => {
  const http = await importOriginal<typeof import("@/lib/http")>();
  return { ...http, clientIp: vi.fn(http.clientIp) };
});
const hitRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/core")>()),
  hitRateLimit,
}));

const {
  addDeviceAccount,
  countSignUp,
  DEVICE_ACCOUNTS_COOKIE,
  MAX_DEVICE_ACCOUNTS,
  openDeviceAccounts,
  rememberDeviceAccount,
  sealDeviceAccounts,
} = await import("@/lib/account-counts");
const { clientIp } = await import("@/lib/http");
const { setProductEventSender } = await import("@/lib/telemetry/analytics");

const key = "unit-test-secret-0123456789abcdef0123456789";
const cookie = (value: string) => `other=1; ${DEVICE_ACCOUNTS_COOKIE}=${value}`;

/** A browser's cookie header after these accounts were used on it, in this order. */
async function browser(userIds: string[], now?: number) {
  let header: string | undefined;
  for (const id of userIds) {
    const device = addDeviceAccount(await openDeviceAccounts(header, key, now), id);
    header = cookie(await sealDeviceAccounts(device, key, now));
  }
  return header;
}
const count = async (header: string | undefined, userId: string) =>
  addDeviceAccount(await openDeviceAccounts(header, key), userId).hashes.length;

type Ctx = Parameters<typeof rememberDeviceAccount>[0];
function context(input: {
  path: string;
  header?: string;
  user?: string;
  impersonatedBy?: string;
  twoFactorEnabled?: boolean;
  returned?: unknown;
}) {
  const setCookie = vi.fn();
  const ctx = {
    path: input.path,
    headers: new Headers(input.header ? { cookie: input.header } : {}),
    context: {
      secretConfig: key,
      returned: input.returned,
      newSession: input.user
        ? {
            user: { id: input.user, twoFactorEnabled: input.twoFactorEnabled ?? false },
            session: { impersonatedBy: input.impersonatedBy ?? null },
          }
        : null,
    },
    setCookie,
  } as unknown as Ctx;
  const written = () => setCookie.mock.calls.at(-1)?.[1] as string | undefined;
  return { ctx, setCookie, written };
}

beforeEach(() => {
  setProductEventSender(vi.fn());
  runPromise.mockImplementation(Effect.runPromise);
  hitRateLimit.mockReturnValue(Effect.succeed({ count: 1 }));
});
afterEach(() => {
  setProductEventSender(undefined);
  vi.clearAllMocks();
});

describe("the device accounts cookie", () => {
  it("counts each account once, whatever the order", async () => {
    expect(await count(undefined, "a")).toBe(1);
    expect(await count(await browser(["a"]), "a")).toBe(1);
    expect(await count(await browser(["a"]), "b")).toBe(2);
    expect(await count(await browser(["a", "b", "a"]), "b")).toBe(2);
    expect(await count(await browser(["a", "b"]), "c")).toBe(3);
  });

  it("stops at the cap, and is the same size however many accounts it holds", async () => {
    const many = Array.from({ length: MAX_DEVICE_ACCOUNTS + 5 }, (_, i) => `user-${i}`);
    const full = await browser(many);
    expect(await count(full, "new")).toBe(MAX_DEVICE_ACCOUNTS);
    const none = await sealDeviceAccounts(await openDeviceAccounts(undefined, key), key);
    expect(full).toHaveLength(cookie(none).length);
    expect(none.length).toBeLessThan(1000);
  });

  it("counts a missing, expired, tampered or foreign cookie as none", async () => {
    const header = (await browser(["a", "b"]))!;
    const tampered = `${header.slice(0, -2)}${header.endsWith("00") ? "11" : "00"}`;
    const year = 365 * 24 * 60 * 60 * 1000;
    expect(await count("other=1", "c")).toBe(1);
    expect(await count(tampered, "c")).toBe(1);
    expect(await count(cookie("not-sealed"), "c")).toBe(1);
    expect(await count(await browser(["a", "b"], Date.now() - 2 * year), "c")).toBe(1);
    expect((await openDeviceAccounts(header, `${key}-other`)).hashes).toEqual([]);
  });

  it("holds no user id, and two browsers hash the same account differently", async () => {
    const one = addDeviceAccount(await openDeviceAccounts(undefined, key), "user-1");
    const two = addDeviceAccount(await openDeviceAccounts(undefined, key), "user-1");
    expect(JSON.stringify(one)).not.toContain("user-1");
    expect(one.hashes).not.toEqual(two.hashes);
  });
});

describe("rememberDeviceAccount", () => {
  it("adds the account of every new session, a redirect included", async () => {
    const header = await browser(["a"]);
    for (const path of ["/sign-in/email", "/callback/:id", "/passkey/verify-authentication"]) {
      const returned = path === "/callback/:id" ? new APIError("FOUND") : {};
      const { ctx, written } = context({ path, header, user: "b", returned });
      await rememberDeviceAccount(ctx);
      expect(await count(cookie(written()!), "c"), path).toBe(3);
    }
  });

  it("adds an email sign-up that has no session yet", async () => {
    const { ctx, written } = context({ path: "/sign-up/email", returned: {} });
    await countSignUp("a", ctx);
    await rememberDeviceAccount(ctx);
    expect(await count(cookie(written()!), "b")).toBe(2);
  });

  it("a sign-up for an address that has an account sets the cookie but adds nothing", async () => {
    const { ctx, written } = context({
      path: "/sign-up/email",
      header: await browser(["a"]),
      returned: { user: { id: "made-up" } },
    });
    await rememberDeviceAccount(ctx);
    expect(await count(cookie(written()!), "b")).toBe(2);
  });

  it("leaves the cookie alone for impersonation, sign-out and failed sign-ups", async () => {
    for (const input of [
      { path: "/admin/impersonate-user", user: "customer", impersonatedBy: "admin" },
      { path: "/get-session", user: "customer", impersonatedBy: "admin" },
      { path: "/sign-out", returned: { success: true } },
      { path: "/sign-up/email", returned: new APIError("BAD_REQUEST") },
    ]) {
      const { ctx, setCookie } = context(input);
      await rememberDeviceAccount(ctx);
      expect(setCookie, input.path).not.toHaveBeenCalled();
    }
  });

  it("adds an account with a second factor once the code is checked, not at the password", async () => {
    const mfa = { user: "a", twoFactorEnabled: true, returned: {} };
    const password = context({ path: "/sign-in/email", ...mfa });
    await rememberDeviceAccount(password.ctx);
    expect(password.setCookie).not.toHaveBeenCalled();
    const code = context({ path: "/two-factor/verify-totp", ...mfa });
    await rememberDeviceAccount(code.ctx);
    expect(await count(cookie(code.written()!), "b")).toBe(2);
  });

  it("sets no cookie without analytics", async () => {
    setProductEventSender(undefined);
    for (const path of ["/sign-up/email", "/sign-in/email"]) {
      const { ctx, setCookie } = context({ path, user: "a", returned: {} });
      await rememberDeviceAccount(ctx);
      expect(setCookie, path).not.toHaveBeenCalled();
    }
  });

  it("logs a failure instead of throwing", async () => {
    const { ctx, setCookie } = context({ path: "/sign-in/email", user: "a", returned: {} });
    setCookie.mockImplementation(() => {
      throw new Error("no");
    });
    await expect(rememberDeviceAccount(ctx)).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.account_count_failed", kind: "device" }),
    );
  });
});

describe("countSignUp", () => {
  it("reports both counts", async () => {
    hitRateLimit.mockReturnValue(Effect.succeed({ count: 4 }));
    const { ctx } = context({ path: "/sign-up/email", header: await browser(["a", "b"]) });
    expect(await countSignUp("c", ctx)).toEqual({ device_accounts: 3, network_sign_ups_today: 4 });
  });

  it.each([
    ["fails", Effect.fail(new Error("no database"))],
    ["is slow", Effect.never],
  ])("still reports the device when the network count %s", async (_, result) => {
    hitRateLimit.mockReturnValue(result);
    const { ctx } = context({ path: "/sign-up/email" });
    expect(await countSignUp("a", ctx)).toEqual({ device_accounts: 1 });
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.account_count_failed", kind: "network" }),
    );
  });

  it("does no work without a browser or without analytics", async () => {
    expect(await countSignUp("a", null)).toEqual({});
    setProductEventSender(undefined);
    expect(await countSignUp("a", context({ path: "/sign-up/email" }).ctx)).toEqual({});
    expect(runPromise).not.toHaveBeenCalled();
  });

  it("counts one network per IPv4 address and per IPv6 /64, under a key without the address", async () => {
    const counted = async (ip: string) => {
      const { ctx } = context({ path: "/sign-up/email" });
      ctx.headers!.set("x-forwarded-for", ip);
      await countSignUp("a", ctx);
      const [key, windowMs, max] = hitRateLimit.mock.lastCall!;
      expect(key).toMatch(/^sign-up-count:[0-9a-f]{64}$/);
      expect([windowMs, max]).toEqual([24 * 60 * 60 * 1000, Infinity]);
      return key as string;
    };
    const home = await counted("2001:db8:1:2::1");
    expect(await counted("2001:db8:1:2:ffff:aaaa:bbbb:cccc")).toBe(home);
    expect(await counted("2001:db8:1:3::1")).not.toBe(home);
    expect(await counted("::ffff:192.0.2.1")).toBe(await counted("192.0.2.1"));
  });

  it("leaves the network out when the address is unknown", async () => {
    vi.mocked(clientIp).mockReturnValueOnce(null);
    const { ctx } = context({ path: "/sign-up/email" });
    expect(await countSignUp("a", ctx)).toEqual({ device_accounts: 1 });
    expect(hitRateLimit).not.toHaveBeenCalled();
  });
});
