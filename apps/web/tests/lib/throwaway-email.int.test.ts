/**
 * Throwaway addresses are refused at sign-up and email change, and nowhere else, through the HTTP
 * handler against real Postgres. Skipped unless INTEGRATION=1.
 */
import { createDb, eq, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { THROWAWAY_EMAIL } from "@/lib/auth-errors";
import { AUTH_EMAILS_PER_HOUR } from "@/lib/email-limits";
import { logger } from "@/lib/log";

const enabled = process.env.INTEGRATION === "1";
/** Who was mailed since the setup of the test. */
const sent: unknown[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input.to);
    return { delivered: true };
  },
}));

const tag = `int-throwaway-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const POSTHOG_KEY = "phc_intNotARealProjectKey";
let ip = 0;

describe.skipIf(!enabled)("throwaway email addresses", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  const info = vi.spyOn(logger, "info");
  let auth: typeof import("@/lib/auth").auth;
  let analytics: typeof import("@/lib/telemetry/analytics");

  beforeAll(async () => {
    // Read once when lib/consent/env.ts loads. With product events on, a sign-up sets cookies.
    vi.stubEnv("VISITOR_POSTHOG_KEY", POSTHOG_KEY);
    ({ auth } = await import("@/lib/auth"));
    analytics = await import("@/lib/telemetry/analytics");
    analytics.setProductEventSender(() => {});
  }, 60_000);

  beforeEach(() => {
    sent.length = 0;
    info.mockClear();
  });

  afterAll(async () => {
    analytics?.setProductEventSender(undefined);
    vi.unstubAllEnvs();
    const rows = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`${user.email} like ${`${tag}%`}`);
    for (const { id } of rows) {
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
      );
      await db.delete(user).where(eq(user.id, id));
    }
  });

  const visitor = encodeURIComponent(
    JSON.stringify({ distinct_id: crypto.randomUUID(), $device_id: crypto.randomUUID() }),
  );
  const post = (path: string, body: unknown, cookie = `ph_${POSTHOG_KEY}_posthog=${visitor}`) =>
    auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": `10.78.0.${++ip}`,
          cookie,
        },
        body: JSON.stringify(body),
      }),
    );
  const signUp = (email: string) => post("/sign-up/email", { email, password, name: "Someone" });
  const cookies = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
  const find = async (email: string) =>
    (await db.select({ id: user.id }).from(user).where(eq(user.email, email)))[0];
  const refusals = () =>
    info.mock.calls.map(([event]) => event).filter((e) => e.event.includes("throwaway"));

  /** An account from before the check: signed up, then moved to a throwaway address. */
  async function existing(name: string) {
    const res = await signUp(`${tag}-${name}@example.com`);
    expect(res.status).toBe(200);
    const email = `${tag}-${name}@mailinator.com`;
    const { id } = (await find(`${tag}-${name}@example.com`))!;
    await db.update(user).set({ email }).where(eq(user.id, id));
    sent.length = 0;
    info.mockClear();
    return { id, email, cookie: cookies(res) };
  }

  it("refuses a sign-up the same way with and without an account there, and leaves nothing behind", async () => {
    const taken = await existing("taken");
    const answers = [];
    for (const email of [taken.email, `${tag}-new@mailinator.com`]) {
      const res = await signUp(email);
      expect(res.headers.getSetCookie(), "a refused sign-up is not an answered one").toEqual([]);
      answers.push([res.status, await res.json()]);
    }
    expect(answers[0]).toEqual([400, THROWAWAY_EMAIL]);
    expect(answers[1]).toEqual(answers[0]);
    expect(await find(`${tag}-new@mailinator.com`)).toBeUndefined();
    expect(sent).toEqual([]);
    expect(refusals()).toEqual(
      Array(2).fill({ event: "auth.throwaway_email_refused", unit: "log", kind: "sign-up" }),
    );
  });

  it("marks the visits of a sign-up that goes through", async () => {
    expect(cookies(await signUp(`${tag}-kept@example.com`))).toContain("visits_linked=1");
  });

  it("refuses an email change after the step-up, using up none of the address's hourly emails", async () => {
    const { id, cookie } = await existing("change");
    const toThrowaway = () => post("/change-email", { newEmail: `${tag}@yopmail.com` }, cookie);
    const unproven = await toThrowaway();
    expect([unproven.status, (await unproven.json()).code]).toEqual([403, "STEP_UP_REQUIRED"]);
    expect(refusals()).toEqual([]);

    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, id));
    const tries = AUTH_EMAILS_PER_HOUR + 1;
    for (let i = 0; i < tries; i++) {
      const refused = await toThrowaway();
      expect([refused.status, await refused.json()]).toEqual([400, THROWAWAY_EMAIL]);
    }
    expect(sent).toEqual([]);
    expect(refusals()).toEqual(
      Array(tries).fill({
        event: "auth.throwaway_email_refused",
        unit: "log",
        kind: "email-change",
      }),
    );
    const allowed = await post("/change-email", { newEmail: `${tag}-moved@example.com` }, cookie);
    expect(allowed.status).toBe(200);
  });

  it("leaves an existing account its sign-in, password reset and confirmation email", async () => {
    const { email } = await existing("works");
    expect((await post("/sign-in/email", { email, password })).status).toBe(200);
    expect((await post("/request-password-reset", { email })).status).toBe(200);
    expect((await post("/send-verification-email", { email })).status).toBe(200);
    expect(sent).toEqual([email, email]);
    expect(refusals()).toEqual([]);
  });
});
