/**
 * `signed_up` carries how many accounts the browser and the network have, through the HTTP handler
 * against real Postgres. Skipped unless INTEGRATION=1.
 */
import { createDb, eq, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductEvent } from "@/lib/telemetry/analytics";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const tag = `int-counts-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const POSTHOG_KEY = "phc_intNotARealProjectKey";
const DAY = 24 * 60 * 60 * 1000;
// A new /64 per run and test: earlier runs may have left sessions behind.
const run = Date.now().toString(16).slice(-8);
let nets = 0;
const newNetwork = () => {
  const prefix = `2001:db8:${run.slice(0, 4)}:${(parseInt(run.slice(4), 16) ^ ++nets).toString(16)}`;
  let host = 0;
  return () => `${prefix}::${(++host).toString(16)}`;
};

type Jar = Record<string, string>;

describe.skipIf(!enabled)("account counts on signed_up", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let analytics: typeof import("@/lib/telemetry/analytics");
  const events: ProductEvent[] = [];

  beforeAll(async () => {
    // Read once when lib/consent/env.ts loads.
    vi.stubEnv("VISITOR_POSTHOG_KEY", POSTHOG_KEY);
    ({ auth } = await import("@/lib/auth"));
    analytics = await import("@/lib/telemetry/analytics");
    analytics.setProductEventSender((event) => events.push(event));
  }, 60_000);

  beforeEach(() => {
    events.length = 0;
  });

  afterAll(async () => {
    analytics?.setProductEventSender(undefined);
    vi.unstubAllEnvs();
    const rows = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`${user.email} like ${`${tag}%`}`);
    for (const { id } of rows) await remove(id);
  });

  async function remove(id: string) {
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
    );
    await db.delete(user).where(eq(user.id, id));
  }

  async function post(path: string, body: unknown, jar: Jar, ip: string) {
    const res = await auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": ip,
          cookie: Object.entries(jar)
            .map(([k, v]) => `${k}=${v}`)
            .join("; "),
        },
        body: JSON.stringify(body),
      }),
    );
    expect(res.status, path).toBe(200);
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(";")[0]!;
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(line)) delete jar[pair.slice(0, at)];
      else jar[pair.slice(0, at)] = pair.slice(at + 1);
    }
  }

  async function signUp(name: string, jar: Jar, ip: string) {
    await post("/sign-up/email", { email: `${tag}-${name}@example.com`, password, name }, jar, ip);
    const event = events.at(-1);
    expect(event?.name).toBe("signed_up");
    const { device_accounts, network_accounts } = event!.props!;
    return { id: event!.userId, counts: [device_accounts, network_accounts] };
  }

  it("counts a second sign-up from one browser and one network", async () => {
    const jar: Jar = {};
    const ip = newNetwork();
    expect((await signUp("first", jar, ip())).counts).toEqual([1, 1]);
    expect((await signUp("second", jar, ip())).counts).toEqual([2, 2]);
    expect(JSON.stringify(events)).not.toContain("2001:");
  });

  it("keeps the browser's count through sign-out, a second sign-in and account deletion", async () => {
    const jar: Jar = {};
    const ip = newNetwork();
    const first = await signUp("kept-first", jar, ip());
    await post("/sign-out", {}, jar, ip());
    expect((await signUp("kept-second", jar, ip())).counts[0]).toBe(2);
    await post("/sign-out", {}, jar, ip());
    const email = `${tag}-kept-first@example.com`;
    await post("/sign-in/email", { email, password }, jar, ip());
    await remove(first.id);
    expect((await signUp("kept-third", jar, newNetwork()())).counts).toEqual([3, 1]);
  });

  it("links a browser's visits to the first account only, and its id to every account", async () => {
    const device = crypto.randomUUID();
    const visitor = crypto.randomUUID();
    const visits = (id: string) => ({
      [`ph_${POSTHOG_KEY}_posthog`]: encodeURIComponent(
        JSON.stringify({ distinct_id: id, $device_id: device }),
      ),
    });
    const jar: Jar = visits(visitor);
    const ip = newNetwork();
    await signUp("visit-first", jar, ip());
    expect(events.at(-1)).toMatchObject({ visitorId: visitor, props: { $device_id: device } });
    expect(jar.visits_linked).toBe("1");

    // No public page has run since, so the browser still has the first account's visitor id.
    await signUp("visit-second", jar, ip());
    expect(events.at(-1)!.visitorId).toBeUndefined();
    expect(events.at(-1)!.props).toMatchObject({ $device_id: device });

    const declined = {
      ...visits(crypto.randomUUID()),
      consent: encodeURIComponent(
        `v=3&ts=${Math.floor(Date.now() / 1000)}&analytics=0&marketing=0&pagecounts=0`,
      ),
    };
    await signUp("visit-declined", declined, newNetwork()());
    expect(events.at(-1)!.visitorId).toBeUndefined();
    expect(events.at(-1)!.props).not.toHaveProperty("$device_id");
    expect(declined).not.toHaveProperty("visits_linked");
  });

  it("keeps browsers apart, and leaves out old accounts and impersonation on the network", async () => {
    const ip = newNetwork();
    const old = await signUp("net-old", {}, ip());
    const helped = await signUp("net-helped", {}, ip());
    await db
      .update(user)
      .set({ createdAt: new Date(Date.now() - 31 * DAY) })
      .where(eq(user.id, old.id));
    await db.update(session).set({ impersonatedBy: old.id }).where(eq(session.userId, helped.id));
    expect((await signUp("net-new", {}, ip())).counts).toEqual([1, 1]);
  });
});
