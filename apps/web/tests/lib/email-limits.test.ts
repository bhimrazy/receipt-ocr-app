import { beforeEach, describe, expect, it, vi } from "vitest";

const hits = new Map<string, number>();
const hitRateLimit = vi.fn((key: string, _windowMs: number, max: number) => {
  const count = (hits.get(key) ?? 0) + 1;
  hits.set(key, count);
  return { allowed: count <= max, retryAfterSeconds: 60 };
});
const clearRateLimit = vi.fn((key: string) => {
  hits.delete(key);
});
const runPromise = vi.fn(async (value: unknown) => value);
const logger = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));

vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/core")>()),
  hitRateLimit,
  clearRateLimit,
}));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise } }));
vi.mock("@/lib/log", async () => ({
  logger,
  errorFields: (await import("@receipt-ocr/core/telemetry")).errorFields,
}));

const {
  AUTH_EMAILS_PER_HOUR,
  CONTACT_REPLY_LIMITS,
  PASSWORD_CHANGES_PER_WINDOW,
  PASSWORD_CHOICES_PER_WINDOW,
  REQUESTED_EMAILS_PER_HOUR,
  SIGN_IN_ATTEMPTS_PER_WINDOW,
  allowAuthEmail,
  allowContactReply,
  allowPasswordChange,
  allowPasswordChoice,
  allowRequestedEmail,
  allowSignInAttempt,
  clearSignInAttempts,
} = await import("@/lib/email-limits");

beforeEach(() => {
  hits.clear();
  hitRateLimit.mockClear();
  runPromise.mockClear();
});

describe("allowAuthEmail", () => {
  it(`allows ${AUTH_EMAILS_PER_HOUR} emails an hour per address, then refuses`, async () => {
    const results = [];
    for (let i = 0; i <= AUTH_EMAILS_PER_HOUR; i++) {
      results.push(await allowAuthEmail("change-email", "a@example.com"));
    }
    expect(results).toEqual([...Array(AUTH_EMAILS_PER_HOUR).fill(true), false]);
    expect(hitRateLimit.mock.calls[0][1]).toBe(60 * 60 * 1000);
  });

  it("treats case and padding as the same address, and counts kinds separately", async () => {
    for (let i = 0; i < AUTH_EMAILS_PER_HOUR; i++) {
      await allowAuthEmail("change-email", ` User@Example.com`);
    }
    expect(await allowAuthEmail("change-email", "user@example.com")).toBe(false);
    expect(await allowAuthEmail("delete-account", "user@example.com")).toBe(true);
  });

  it("keys on a hash, never the address itself", async () => {
    await allowAuthEmail("change-email", "secret@example.com");
    const key = hitRateLimit.mock.calls[0][0];
    expect(key).not.toContain("secret");
    expect(key).toMatch(/^email:change-email:[0-9a-f]{64}$/);
  });

  it("lets the email through and logs when the limiter fails", async () => {
    runPromise.mockRejectedValueOnce(new Error("db down for a@example.com"));
    expect(await allowAuthEmail("account-exists", "a@example.com")).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.email_rate_limit_failed", kind: "account-exists" }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("example.com");
  });
});

describe("allowRequestedEmail", () => {
  const ask = async (ip: string | null, times: number, kind = "password-reset" as const) => {
    let allowed = 0;
    for (let i = 0; i < times; i++) {
      if (await allowRequestedEmail(kind, "a@example.com", ip)) allowed++;
    }
    return allowed;
  };

  it(`allows ${AUTH_EMAILS_PER_HOUR} an hour per address and client IP, whatever another IP asked for`, async () => {
    expect(await ask("1.1.1.1", 20)).toBe(AUTH_EMAILS_PER_HOUR);
    expect(await ask("2.2.2.2", 20)).toBe(AUTH_EMAILS_PER_HOUR);
    expect(await allowRequestedEmail("password-reset", "b@example.com", "1.1.1.1")).toBe(true);
    expect(await allowRequestedEmail("verification", "a@example.com", "1.1.1.1")).toBe(true);
  });

  it(`allows one address ${REQUESTED_EMAILS_PER_HOUR} an hour from any number of IPs`, async () => {
    let allowed = 0;
    for (let i = 0; i < 20; i++) allowed += await ask(`3.3.3.${i}`, 2);
    expect(allowed).toBe(REQUESTED_EMAILS_PER_HOUR);
  });

  it("counts callers without a client IP together", async () => {
    expect(await ask(null, 5)).toBe(AUTH_EMAILS_PER_HOUR);
  });

  it("stores neither the address nor the IP", async () => {
    await allowRequestedEmail("verification", "secret@example.com", "9.8.7.6");
    const keys = hitRateLimit.mock.calls.map(([key]) => key);
    expect(keys).toEqual([
      expect.stringMatching(/^email:verification:[0-9a-f]{64}:[0-9a-f]{64}$/),
      expect.stringMatching(/^email:verification:[0-9a-f]{64}$/),
    ]);
  });
});

describe("sign-in attempt limit", () => {
  it("allows 10 attempts per address, case-insensitively, then blocks; other addresses are unaffected", async () => {
    const results = [];
    for (let i = 0; i < SIGN_IN_ATTEMPTS_PER_WINDOW + 2; i++) {
      results.push(await allowSignInAttempt(i % 2 ? " A@Example.com" : "a@example.com"));
    }
    expect(results).toEqual([...Array(SIGN_IN_ATTEMPTS_PER_WINDOW).fill(true), false, false]);
    expect(await allowSignInAttempt("b@example.com")).toBe(true);
  });

  it("keys on a hash over a 15 minute window", async () => {
    await allowSignInAttempt("secret@example.com");
    const [key, windowMs] = hitRateLimit.mock.calls[0];
    expect(key).toMatch(/^signin-fail:[0-9a-f]{64}$/);
    expect(key).not.toContain("secret");
    expect(windowMs).toBe(15 * 60 * 1000);
  });

  it("clearing after a correct sign-in resets the count", async () => {
    for (let i = 0; i < SIGN_IN_ATTEMPTS_PER_WINDOW + 1; i++)
      await allowSignInAttempt("a@example.com");
    expect(await allowSignInAttempt("a@example.com")).toBe(false);
    await clearSignInAttempts(" A@example.com");
    expect(await allowSignInAttempt("a@example.com")).toBe(true);
  });

  it("lets the attempt through when the limiter fails", async () => {
    runPromise.mockRejectedValueOnce(new Error("db down"));
    expect(await allowSignInAttempt("a@example.com")).toBe(true);
    runPromise.mockRejectedValueOnce(new Error("db down"));
    await expect(clearSignInAttempts("a@example.com")).resolves.toBeUndefined();
  });
});

describe("allowContactReply", () => {
  it(`allows ${CONTACT_REPLY_LIMITS.perAddress} reply per address a day, whatever the case or IP`, async () => {
    expect(await allowContactReply("a@example.com", "1.1.1.1")).toBe(true);
    expect(await allowContactReply(" A@Example.com", "2.2.2.2")).toBe(false);
    expect(await allowContactReply("b@example.com", "1.1.1.1")).toBe(true);
    for (const [, windowMs] of hitRateLimit.mock.calls) expect(windowMs).toBe(24 * 60 * 60 * 1000);
  });

  it("counts +tag aliases, and Gmail dots and googlemail.com, as one address", async () => {
    expect(await allowContactReply("jane.doe@gmail.com", "1.1.1.1")).toBe(true);
    expect(await allowContactReply("janedoe+a@googlemail.com", "2.2.2.2")).toBe(false);
    expect(await allowContactReply("J.a.n.e.Doe+x@Gmail.com", "3.3.3.3")).toBe(false);
    expect(await allowContactReply("ann+1@example.com", "4.4.4.4")).toBe(true);
    expect(await allowContactReply("ann+2@example.com", "5.5.5.5")).toBe(false);
    // Dots matter outside Gmail.
    expect(await allowContactReply("a.nn@example.com", "6.6.6.6")).toBe(true);
  });

  it(`allows at most ${CONTACT_REPLY_LIMITS.perIp} replies a day from one IP`, async () => {
    const results = [];
    for (let i = 0; i <= CONTACT_REPLY_LIMITS.perIp; i++) {
      results.push(await allowContactReply(`user${i}@example.com`, "9.9.9.9"));
    }
    expect(results).toEqual([...Array(CONTACT_REPLY_LIMITS.perIp).fill(true), false]);
  });

  it("doesn't use up an address's reply when the IP is over its cap", async () => {
    for (let i = 0; i < CONTACT_REPLY_LIMITS.perIp; i++) {
      await allowContactReply(`user${i}@example.com`, "9.9.9.9");
    }
    expect(await allowContactReply("victim@example.com", "9.9.9.9")).toBe(false);
    expect(await allowContactReply("victim@example.com", "8.8.8.8")).toBe(true);
  });

  it("caps by address alone without a client IP", async () => {
    expect(await allowContactReply("a@example.com", null)).toBe(true);
    expect(await allowContactReply("b@example.com", null)).toBe(true);
    expect(await allowContactReply("a@example.com", null)).toBe(false);
  });

  it("keys on hashes, never the address or IP", async () => {
    await allowContactReply("secret@example.com", "203.0.113.7");
    const keys = hitRateLimit.mock.calls.map(([key]) => key);
    expect(keys).toEqual([
      expect.stringMatching(/^contact-reply:ip:[0-9a-f]{64}$/),
      expect.stringMatching(/^contact-reply:to:[0-9a-f]{64}$/),
    ]);
    expect(keys.join()).not.toMatch(/secret|203\.0/);
  });

  it("skips the reply and logs when the limiter fails", async () => {
    runPromise.mockRejectedValueOnce(new Error("db down for a@example.com"));
    expect(await allowContactReply("a@example.com", "1.1.1.1")).toBe(false);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "contact.reply_rate_limit_failed" }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("example.com");
  });
});

describe("allowPasswordChange", () => {
  it("caps attempts per user", async () => {
    for (let i = 0; i < PASSWORD_CHANGES_PER_WINDOW; i++) {
      expect(await allowPasswordChange("u1")).toBe(true);
    }
    expect(await allowPasswordChange("u1")).toBe(false);
    expect(await allowPasswordChange("u2")).toBe(true);
  });
});

describe("password choices on /confirm-email", () => {
  it("counts per address, on a hash, apart from sign-in attempts", async () => {
    for (let i = 0; i < SIGN_IN_ATTEMPTS_PER_WINDOW; i++) await allowSignInAttempt("a@example.com");
    const results = [];
    for (let i = 0; i <= PASSWORD_CHOICES_PER_WINDOW; i++) {
      results.push(await allowPasswordChoice("a@example.com"));
    }
    expect(results).toEqual([...Array(PASSWORD_CHOICES_PER_WINDOW).fill(true), false]);
    expect(await allowPasswordChoice("b@example.com")).toBe(true);
    expect(hitRateLimit.mock.lastCall![0]).toMatch(/^confirm-email:[0-9a-f]{64}$/);
  });
});
