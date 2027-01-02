/**
 * `signed_up` carries how many accounts the browser has and how many sign-ups its network made today, through the HTTP handler
 * against real Postgres. Skipped unless INTEGRATION=1.
 */
import { createDb, eq, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductEvent } from "@/lib/telemetry/analytics";
import { cheapPasswords } from "../cheap-passwords";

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
// A new /64 per run and test: earlier runs may have left counters behind.
const run = Date.now().toString(16).slice(-8);
let nets = 0;
const newNetwork = () => {
  const prefix = `2001:db8:${run.slice(0, 4)}:${(parseInt(run.slice(4), 16) ^ ++nets).toString(16)}`;
  let host = 0;
  return () => `${prefix}::${(++host).toString(16)}`;
};

type Jar = Record<string, string>;
const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

describe.skipIf(!enabled)("account counts on signed_up", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let analytics: typeof import("@/lib/telemetry/analytics");
  const events: ProductEvent[] = [];

  beforeAll(async () => {
    // Read once when lib/consent/env.ts and lib/env.ts load.
    vi.stubEnv("VISITOR_POSTHOG_KEY", POSTHOG_KEY);
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
    await cheapPasswords();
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
          cookie: cookieHeader(jar),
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
    return res;
  }

  async function signUp(name: string, jar: Jar, ip: string) {
    await post("/sign-up/email", { email: `${tag}-${name}@example.com`, password, name }, jar, ip);
    const event = events.at(-1);
    expect(event?.name).toBe("signed_up");
    const { device_accounts, network_sign_ups_today } = event!.props!;
    return { id: event!.userId!, counts: [device_accounts, network_sign_ups_today] };
  }

  it("counts a second sign-up from one browser and one network", async () => {
    const jar: Jar = {};
    const ip = newNetwork();
    expect((await signUp("first", jar, ip())).counts).toEqual([1, 1]);
    expect((await signUp("second", jar, ip())).counts).toEqual([2, 2]);
    expect(JSON.stringify(events)).not.toContain("2001:");
  });

  it("keeps both counts through sign-out, a second sign-in and account deletion", async () => {
    const jar: Jar = {};
    const ip = newNetwork();
    const first = await signUp("kept-first", jar, ip());
    await post("/sign-out", {}, jar, ip());
    expect((await signUp("kept-second", jar, ip())).counts).toEqual([2, 2]);
    await post("/sign-out", {}, jar, ip());
    const email = `${tag}-kept-first@example.com`;
    await post("/sign-in/email", { email, password }, jar, ip());
    await remove(first.id);
    expect((await signUp("kept-third", jar, ip())).counts).toEqual([3, 3]);
  });

  const visits = (id: string, device: string) => ({
    [`ph_${POSTHOG_KEY}_posthog`]: encodeURIComponent(
      JSON.stringify({ distinct_id: id, $device_id: device }),
    ),
  });

  it("links a browser's visits to the first account only, and its id to every account", async () => {
    const device = crypto.randomUUID();
    const visitor = crypto.randomUUID();
    const jar: Jar = visits(visitor, device);
    const ip = newNetwork();
    await signUp("visit-first", jar, ip());
    expect(events.at(-1)).toMatchObject({ visitorId: visitor, props: { $device_id: device } });
    expect(jar.visits_linked).toBe("1");

    // No public page has run since, so the browser still has the first account's visitor id.
    await signUp("visit-second", jar, ip());
    expect(events.at(-1)!.visitorId).toBeUndefined();
    expect(events.at(-1)!.props).toMatchObject({ $device_id: device });

    const declined = {
      ...visits(crypto.randomUUID(), device),
      consent: encodeURIComponent(
        `v=2&ts=${Math.floor(Date.now() / 1000)}&analytics=0&marketing=0&pagecounts=0`,
      ),
    };
    await signUp("visit-declined", declined, newNetwork()());
    expect(events.at(-1)!.visitorId).toBeUndefined();
    expect(events.at(-1)!.props).not.toHaveProperty("$device_id");
    expect(declined).not.toHaveProperty("visits_linked");
  });

  it("links the visits before a Google sign-up", async () => {
    const { socialProviders } = await auth.$context;
    const google = socialProviders.find((provider) => provider.id === "google")!;
    // Google's answer to the code exchange. Only that request is replaced: the callback is real.
    google.validateAuthorizationCode = async ({ code }: { code: string }) => ({
      idToken: `h.${code}.s`,
    });
    const device = crypto.randomUUID();
    const visitor = crypto.randomUUID();
    const jar: Jar = visits(visitor, device);
    const body = { provider: "google", callbackURL: "/app", disableRedirect: true };
    const started = await post("/sign-in/social", body, jar, newNetwork()());
    const { url } = (await started.json()) as { url: string };
    const email = `${tag}-visit-google@example.com`;
    const profile = { sub: `${tag}-sub`, email, email_verified: true, name: "Owner" };
    const code = Buffer.from(JSON.stringify(profile)).toString("base64url");
    const state = encodeURIComponent(new URL(url).searchParams.get("state")!);
    const res = await auth.handler(
      new Request(`${origin}/api/auth/callback/google?code=${code}&state=${state}`, {
        headers: { cookie: cookieHeader(jar) },
      }),
    );
    expect(events.at(-1)).toMatchObject({
      visitorId: visitor,
      props: { method: "google", $device_id: device },
    });
    expect(res.headers.getSetCookie().join()).toContain("visits_linked=1");
  });

  it("gives an account an admin creates none of the admin's visits", async () => {
    const jar: Jar = {};
    const admin = await signUp("visit-admin", jar, newNetwork()());
    await db
      .update(user)
      .set({ role: "admin", twoFactorEnabled: true })
      .where(eq(user.id, admin.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));
    const signedIn = Object.entries(jar).filter(([name]) => name.includes("session_token"));
    const made = await auth.api.createUser({
      body: { email: `${tag}-visit-made@example.com`, password, name: "Made" },
      headers: new Headers({
        cookie: cookieHeader({
          ...Object.fromEntries(signedIn),
          ...visits(crypto.randomUUID(), crypto.randomUUID()),
        }),
      }),
      returnHeaders: true,
    });
    const event = events.at(-1)!;
    expect(event).toMatchObject({ userId: made.response.user.id, props: { method: "other" } });
    expect(event.visitorId).toBeUndefined();
    expect(event.props).not.toHaveProperty("$device_id");
    expect(made.headers.getSetCookie().join()).not.toContain("visits_linked");
  });

  it("keeps browsers and networks apart", async () => {
    const jar: Jar = {};
    const ip = newNetwork();
    await signUp("apart-first", jar, ip());
    expect((await signUp("apart-browser", {}, ip())).counts).toEqual([1, 2]);
    expect((await signUp("apart-network", jar, newNetwork()())).counts).toEqual([2, 1]);
  });
});
