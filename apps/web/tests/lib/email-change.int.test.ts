/**
 * An email change is finished only by the account it belongs to, signed in: the links through the
 * real HTTP handler, then /change-email's checks and its action, against real Postgres. Skipped
 * unless INTEGRATION=1.
 */
import { createDb, eq, session, sql, user, verification } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { APIError, createEmailVerificationToken } from "better-auth/api";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cheapPasswords } from "../cheap-passwords";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];
const mailer = { down: false };

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    if (mailer.down) throw new Error("down");
    sent.push(input);
    return { delivered: true };
  },
}));

type Jar = Map<string, string>;
/** The browser the page and the action run for. */
const browser = vi.hoisted(() => ({ jar: new Map<string, string>() }));
const cookieHeader = (jar: Jar) => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      cookie: [...browser.jar].map(([name, value]) => `${name}=${value}`).join("; "),
    }),
  cookies: async () => ({
    get: (name: string) =>
      browser.jar.has(name) ? { name, value: browser.jar.get(name)! } : undefined,
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (value === "" || options?.maxAge === 0) browser.jar.delete(name);
      else browser.jar.set(name, encodeURIComponent(value));
    },
  }),
}));

const tag = `int-change-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const LINK = "__Host-email-change";
const SIGN_IN = "/sign-in?redirect=%2Fchange-email";
let ip = 0;
const nextIp = () => `10.78.${Math.floor(++ip / 250)}.${ip % 250}`;

const db = createDb(process.env.DATABASE_URL ?? "");
const newAdminAddress = `${tag}-listed@example.com`;

let auth: typeof import("@/lib/auth").auth;
let inspectEmailChange: typeof import("@/lib/change-email").inspectEmailChange;
let changeEmailAction: typeof import("@/app/change-email/actions").changeEmailAction;
let getSession: typeof import("@/lib/session").getSession;

/** env.ts is read once per module load, so each setting gets its own copy of the app. */
const load = async (required: boolean) => {
  vi.resetModules();
  vi.stubEnv("AUTH_REQUIRE_EMAIL_VERIFICATION", String(required));
  vi.stubEnv("ADMIN_EMAILS", newAdminAddress);
  await cheapPasswords();
  ({ auth } = await import("@/lib/auth"));
  ({ inspectEmailChange } = await import("@/lib/change-email"));
  ({ changeEmailAction } = await import("@/app/change-email/actions"));
  ({ getSession } = await import("@/lib/session"));
};

const cleanUp = async () => {
  vi.unstubAllEnvs();
  await db.execute(
    sql`delete from organization where id in (select m.organization_id from member m join "user" u on u.id = m.user_id where u.email like ${`${tag}%`})`,
  );
  await db.delete(user).where(sql`${user.email} like ${`${tag}%`}`);
};

const store = (res: Response, jar: Jar) => {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair!.indexOf("=");
    if (/max-age=0/i.test(line)) jar.delete(pair!.slice(0, at));
    else jar.set(pair!.slice(0, at), pair!.slice(at + 1));
  }
  return res;
};

const post = async (path: string, body: object, jar: Jar) =>
  store(
    await auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          "x-forwarded-for": nextIp(),
          cookie: cookieHeader(jar),
        },
        body: JSON.stringify(body),
      }),
    ),
    jar,
  );

/** Opens a link in a browser: a plain GET. */
const open = async (url: string, jar: Jar) =>
  store(
    await auth.handler(
      new Request(url, { headers: { cookie: cookieHeader(jar), "x-forwarded-for": nextIp() } }),
    ),
    jar,
  );

const row = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0]!;

const signIn = async (email: string, jar: Jar = new Map()) => {
  expect((await post("/sign-in/email", { email, password }, jar)).status).toBe(200);
  return jar;
};

async function account(name: string, emailVerified = true) {
  const email = `${tag}-${name}@example.com`;
  await post("/sign-up/email", { email, password, name }, new Map());
  const [created] = await db
    .update(user)
    .set({ emailVerified })
    .where(eq(user.email, email))
    .returning({ id: user.id });
  return { id: created!.id, email, newEmail: `${tag}-${name}-new@example.com` };
}
type Account = Awaited<ReturnType<typeof account>>;

const STEP = {
  approve: "change-email-confirmation",
  confirm: "change-email-verification",
} as const;
type Step = keyof typeof STEP;

const linkWith = async (
  of: Account,
  { newEmail = of.newEmail, seconds = 3600, claims = {} as object, secret = "" } = {},
) => {
  const key = secret || (await auth.$context).secret;
  const token = await createEmailVerificationToken(key, of.email, newEmail, seconds, {
    userId: of.id,
    ...claims,
  });
  return `${origin}/api/auth/verify-email?token=${token}&callbackURL=%2Fapp%2Fsettings`;
};
const linkFor = (of: Account, step: Step, options: Parameters<typeof linkWith>[1] = {}) =>
  linkWith(of, { ...options, claims: { requestType: STEP[step] } });

const mailedLink = (to: string) =>
  sent
    .filter((mail) => mail.to === to)
    .at(-1)!
    .text.match(/https?:\/\/\S+\/verify-email\?\S+/)![0];

/** What /change-email would show in this browser. */
const page = async (jar: Jar) => {
  browser.jar = jar;
  return inspectEmailChange(jar.get(LINK), (await getSession())?.user ?? null);
};

/** Presses the button that the page would show for this change. */
const press = async (jar: Jar, step: Step, newEmail: string) => {
  browser.jar = jar;
  return changeEmailAction({ step, newEmail });
};

const approved = "/app/settings?change=approved#email-heading";
const done = "/app/settings?change=done#email-heading";

const spyOnErrors = async () => {
  const { logger } = await import("@/lib/log");
  return vi.spyOn(logger, "error").mockImplementation(() => {});
};

beforeEach(() => {
  sent.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  browser.jar = new Map();
});

describe.skipIf(!enabled)("email-change links, with confirmation required", () => {
  beforeAll(() => load(true), 60_000);
  afterAll(cleanUp);

  it("takes both emailed links and the account's own session, and grants nothing else", async () => {
    const owner = await account("journey");
    const newEmail = newAdminAddress;
    const home = await signIn(owner.email);
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, owner.id));
    await db.insert(verification).values({
      id: `${tag}-pending`,
      identifier: `${tag}-pending`,
      value: owner.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    expect((await post("/change-email", { newEmail }, home)).status).toBe(200);
    const approveLink = mailedLink(owner.email);

    // Opened where nobody is signed in: kept, and nothing sent.
    const elsewhere: Jar = new Map();
    const opened = await open(approveLink, elsewhere);
    expect(opened.status).toBe(302);
    expect(opened.headers.get("location")).toBe("/change-email");
    const cookie = opened.headers.getSetCookie().find((line) => line.startsWith(`${LINK}=`))!;
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=3600"])
      expect(cookie).toContain(attribute);
    expect(await page(elsewhere)).toEqual({ state: "sign-in" });
    expect(await press(elsewhere, "approve", newEmail)).toEqual({ ok: false, signIn: SIGN_IN });
    expect(sent.filter((mail) => mail.to === newEmail)).toHaveLength(0);

    await signIn(owner.email, elsewhere);
    const ready = { state: "ready", email: owner.email, newEmail };
    expect(await page(elsewhere)).toEqual({ ...ready, step: "approve" });
    expect(await press(elsewhere, "approve", newEmail)).toEqual({ ok: true, redirectTo: approved });
    expect(elsewhere.has(LINK)).toBe(false);
    expect((await row(owner.id)).email).toBe(owner.email);

    const confirmLink = mailedLink(newEmail);
    await open(confirmLink, elsewhere);
    expect(await page(elsewhere)).toEqual({ ...ready, step: "confirm" });
    expect((await row(owner.id)).email).toBe(owner.email);
    sent.length = 0;
    expect(await press(elsewhere, "confirm", newEmail)).toEqual({ ok: true, redirectTo: done });
    expect(await row(owner.id)).toMatchObject({
      email: newEmail,
      emailVerified: true,
      role: "user",
    });
    // No welcome or other mail; links sent to the old address are gone.
    expect(sent).toHaveLength(0);
    const pending = await db
      .select()
      .from(verification)
      .where(eq(verification.id, `${tag}-pending`));
    expect(pending).toHaveLength(0);
    expect((await signIn(newEmail)).size).toBeGreaterThan(0);

    // Either link again, signed in or not.
    for (const link of [approveLink, confirmLink]) {
      await open(link, elsewhere);
      expect(await page(elsewhere)).toEqual({ state: "done", signedIn: true });
      const stranger: Jar = new Map();
      await open(link, stranger);
      expect(await page(stranger)).toEqual({ state: "done", signedIn: false });
    }
    expect(await press(elsewhere, "confirm", newEmail)).toMatchObject({ link: { state: "done" } });
  });

  it("a link opened by itself does nothing, even in the account's own session", async () => {
    const owner = await account("direct");
    const jar = await signIn(owner.email);
    const before = await row(owner.id);
    const links = [
      await linkFor(owner, "approve"),
      await linkFor(owner, "confirm"),
      // Better Auth changes the address at once for one without a type.
      await linkWith(owner),
    ];
    for (const link of links) {
      for (const cookies of [new Map(), new Map(jar)]) {
        expect((await open(link, cookies)).headers.get("location")).toBe("/change-email");
      }
      // Nor in-process, unless the action says so.
      const token = new URL(link).searchParams.get("token")!;
      const headers = new Headers({ cookie: cookieHeader(jar) });
      await expect(auth.api.verifyEmail({ query: { token }, headers })).rejects.toThrow();
    }
    await open(links[2]!, jar);
    expect(await page(jar)).toEqual({ state: "broken" });
    expect(await row(owner.id)).toEqual(before);
    expect(sent.filter((mail) => mail.to === owner.newEmail)).toHaveLength(0);
  });

  it("refuses another account's session and an admin's, and keeps the link for the right one", async () => {
    const owner = await account("mine");
    const other = await account("other");
    const jar = await signIn(other.email);
    await open(await linkFor(owner, "confirm"), jar);
    const view = { state: "other-account", signedInAs: other.email };
    expect(await page(jar)).toEqual(view);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({ ok: false, link: view });

    // The cookie survives signing out and in as the right account.
    await post("/sign-out", {}, jar);
    expect(await page(jar)).toEqual({ state: "sign-in" });
    await signIn(owner.email, jar);
    const current = await db.select().from(session).where(eq(session.userId, owner.id));
    await db.update(user).set({ role: "admin" }).where(eq(user.id, other.id));
    const setAdmin = (impersonatedBy: string | null) =>
      db.update(session).set({ impersonatedBy }).where(eq(session.id, current[0]!.id));
    await setAdmin(other.id);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({
      ok: false,
      error: "You can't do this while signed in as another user.",
    });
    expect((await row(owner.id)).email).toBe(owner.email);
    await setAdmin(null);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({ ok: true, redirectTo: done });
    expect((await row(other.id)).email).toBe(other.email);
  });

  it("refuses an expired, forged, replaced or missing link", async () => {
    const owner = await account("ended");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "confirm", { seconds: -60 }), jar);
    expect(await page(jar)).toEqual({ state: "expired" });
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({
      ok: false,
      link: { state: "expired" },
    });
    expect(jar.has(LINK)).toBe(false);

    const good = await linkFor(owner, "confirm");
    const forged = await linkFor(owner, "confirm", { secret: "someone-elses-secret-0123456789" });
    const forgedAndPast = await linkFor(owner, "confirm", {
      secret: "someone-elses-secret-0123456789",
      seconds: -60,
    });
    for (const link of [forged, forgedAndPast]) {
      await open(good, jar);
      expect(jar.has(LINK)).toBe(true);
      await open(link, jar);
      expect(jar.has(LINK)).toBe(false);
    }
    // Planted in the cookie directly.
    const planted = new URL(forged).searchParams.get("token")!;
    for (const value of [planted, "garbage", undefined]) {
      if (value) jar.set(LINK, value);
      else jar.delete(LINK);
      expect(await page(jar)).toEqual({ state: "broken" });
      expect(await press(jar, "confirm", owner.newEmail)).toMatchObject({
        link: { state: "broken" },
      });
    }
    // The account's address changed some other way after the link was sent.
    await open(good, jar);
    await db
      .update(user)
      .set({ email: `${tag}-ended-moved@example.com` })
      .where(eq(user.id, owner.id));
    expect(await page(jar)).toEqual({ state: "broken" });
  });

  it("shows a link opened in another tab before applying it", async () => {
    const owner = await account("tabs");
    const jar = await signIn(owner.email);
    const second = `${tag}-tabs-second@example.com`;
    await open(await linkFor(owner, "confirm"), jar);
    await open(await linkFor(owner, "confirm", { newEmail: second }), jar);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({
      ok: false,
      link: { state: "ready", step: "confirm", email: owner.email, newEmail: second },
    });
    expect((await row(owner.id)).email).toBe(owner.email);
  });

  it("says a new address is taken only to whoever opened the link sent to it", async () => {
    const owner = await account("taken");
    const { email: newEmail } = await account("holder");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "approve", { newEmail }), jar);
    expect(await page(jar)).toMatchObject({ state: "ready", step: "approve" });
    await open(await linkFor(owner, "confirm", { newEmail }), jar);
    const taken = { state: "taken", newEmail };
    expect(await page(jar)).toEqual(taken);
    expect(await press(jar, "confirm", newEmail)).toEqual({ ok: false, link: taken });
    expect((await row(owner.id)).email).toBe(owner.email);
  });

  it("shows what the link became when the address is taken between the check and the write", async () => {
    const owner = await account("raced");
    const winner = await account("raced-winner");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "confirm"), jar);
    const logged = await spyOnErrors();
    const apply = auth.api.verifyEmail;
    vi.spyOn(auth.api, "verifyEmail").mockImplementationOnce((async (
      input: Parameters<typeof apply>[0],
    ) => {
      await db.update(user).set({ email: owner.newEmail }).where(eq(user.id, winner.id));
      return apply(input);
    }) as typeof apply);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({
      ok: false,
      link: { state: "taken", newEmail: owner.newEmail },
    });
    expect((await row(owner.id)).email).toBe(owner.email);
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs a failure while the link still works, and keeps the link", async () => {
    const owner = await account("failing");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "confirm"), jar);
    const logged = await spyOnErrors();
    const apply = vi.spyOn(auth.api, "verifyEmail");
    for (const failure of [new APIError("INTERNAL_SERVER_ERROR"), new Error("down")]) {
      logged.mockClear();
      apply.mockRejectedValueOnce(failure);
      expect(await press(jar, "confirm", owner.newEmail)).toEqual({
        ok: false,
        error: "Something went wrong. Try again.",
      });
      expect(logged).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ event: "auth.email_change_failed", user_id: owner.id }),
      );
    }
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({ ok: true, redirectTo: done });
  });

  it("an approval whose email can't be sent says so and keeps the link", async () => {
    const owner = await account("undelivered");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "approve"), jar);
    mailer.down = true;
    try {
      expect(await press(jar, "approve", owner.newEmail)).toEqual({
        ok: false,
        error: "We couldn't send the email. Try again in a minute.",
      });
    } finally {
      mailer.down = false;
    }
    expect(await press(jar, "approve", owner.newEmail)).toEqual({ ok: true, redirectTo: approved });
  });

  it("an approval past the new address's email limit says so and keeps the link", async () => {
    const owner = await account("capped");
    const jar = await signIn(owner.email);
    const link = await linkFor(owner, "approve");
    for (let i = 0; i < 3; i++) {
      await open(link, jar);
      expect(await press(jar, "approve", owner.newEmail)).toMatchObject({ ok: true });
    }
    await open(link, jar);
    expect(await press(jar, "approve", owner.newEmail)).toEqual({
      ok: false,
      error:
        "We've already sent this link several times. Open the newest email at your new address, or start again in Settings in an hour.",
    });
    expect(sent.filter((mail) => mail.to === owner.newEmail)).toHaveLength(3);
    expect(jar.has(LINK)).toBe(true);
  });
});

// Local development and CI's e2e run this way.
describe.skipIf(!enabled)("email-change links, with confirmation off", () => {
  beforeAll(() => load(false), 60_000);
  afterAll(cleanUp);

  it("an unconfirmed account needs only the new address's link, and its own session", async () => {
    const owner = await account("off", false);
    const jar = await signIn(owner.email);
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, owner.id));
    expect((await post("/change-email", { newEmail: owner.newEmail }, jar)).status).toBe(200);
    const elsewhere: Jar = new Map();
    await open(mailedLink(owner.newEmail), elsewhere);
    expect(await page(elsewhere)).toEqual({ state: "sign-in" });
    expect((await row(owner.id)).email).toBe(owner.email);
    await signIn(owner.email, elsewhere);
    expect(await press(elsewhere, "confirm", owner.newEmail)).toEqual({
      ok: true,
      redirectTo: done,
    });
    expect(await row(owner.id)).toMatchObject({ email: owner.newEmail, emailVerified: false });
  });

  it("a confirmed account approves first, as with confirmation required", async () => {
    const owner = await account("off-confirmed");
    const jar = await signIn(owner.email);
    await open(await linkFor(owner, "approve"), jar);
    expect(await press(jar, "approve", owner.newEmail)).toEqual({ ok: true, redirectTo: approved });
    await open(mailedLink(owner.newEmail), jar);
    expect(await press(jar, "confirm", owner.newEmail)).toEqual({ ok: true, redirectTo: done });
    expect((await row(owner.id)).email).toBe(owner.newEmail);
  });
});
