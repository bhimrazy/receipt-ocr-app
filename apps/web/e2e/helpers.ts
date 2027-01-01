import { createHmac } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { totpFromBase32 } from "../lib/totp";

export const PASSWORD = "e2e-password-123";

/**
 * Chromium can't emulate `display-mode: standalone` (Emulation.setEmulatedMedia leaves it false),
 * so the installed app is faked where the app asks: matchMedia, before any page script runs.
 * That drives DISPLAY_MODE_SCRIPT and every client check; the `standalone:` CSS variant follows
 * the attribute that script sets.
 */
export async function emulateStandalone(page: Page) {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = real(query);
      if (query.includes("display-mode: standalone"))
        Object.defineProperty(list, "matches", { get: () => true });
      return list;
    };
  });
}

export function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
}

/**
 * Sign-up is limited to 3 per minute per client IP, and playwright.config.ts gives each worker
 * one IP. A worker that runs a fourth signing-up test inside a minute is told "Too many attempts"
 * and the page stays on /sign-up (the flake seen on several PRs). Each sign-up gets its own
 * address instead. Specs that test the limit itself don't use this helper.
 */
export async function giveFreshClientIp(page: Page) {
  const ip = `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 254 + 1) | 0}`;
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": ip });
}

/** Typing before React hydrates is lost and a submit reloads the page; the form flags when it is ready. */
export async function waitForAuthForm(page: Page) {
  await page.locator("form[data-ready='true']").waitFor();
}

/**
 * Server-rendered controls are visible and clickable before React hydrates, and a click then does
 * nothing. React tags a DOM node with its props once it hydrates it, so wait for that on the
 * control about to be clicked.
 */
export async function waitForHydrated(locator: Locator) {
  // Polled, because on a phone the first render is replaced: the page renders a popover on the
  // server and swaps it for a sheet once it knows the screen is narrow.
  await expect
    .poll(
      () => locator.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))),
      { timeout: 15_000 },
    )
    .toBe(true);
}

/**
 * A new account, signed in on this page's cookies. It opens nothing, so go on with `openPage`. The
 * public pages only know you're signed in after a visit to /app.
 */
export async function signUp(page: Page, email: string) {
  await giveFreshClientIp(page);
  const { origin } = new URL(test.info().project.use.baseURL!);
  const response = await page.request.post(`${origin}/api/auth/sign-up/email`, {
    headers: { origin },
    data: { name: "E2E User", email, password: PASSWORD },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

/**
 * Opens a page and waits until all of it answers a click or typing. The way in after `signUp`: that
 * first page loads with an empty cache, so a plain `goto` and click can come before React hydrates.
 */
export async function openPage(page: Page, path: string) {
  await page.goto(path);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const controls = document.querySelectorAll("a[href], button, input, select, textarea");
          const waiting = [...controls].find(
            (el) => !Object.keys(el).some((key) => key.startsWith("__reactProps$")),
          );
          return waiting?.outerHTML.slice(0, 200) ?? null;
        }),
      { message: `${path} still has a control React hasn't hydrated`, timeout: 15_000 },
    )
    .toBeNull();
}

/** The way a person signs up, ending in the app. For specs about that; others use `signUp`. */
export async function signUpWithForm(page: Page, email: string) {
  await giveFreshClientIp(page);
  await page.goto("/sign-up");
  await waitForAuthForm(page);
  await page.getByLabel("Name").fill("E2E User");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
}

export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
}

export async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await waitForAuthForm(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
}

export async function query<T>(run: (sql: postgres.Sql) => Promise<T>) {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

/** An emailed link's token, signed as Better Auth signs it. */
export function linkToken(claims: object, lifetime = 3600) {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "HS256" })}.${part({ ...claims, iat, exp: iat + lifetime })}`;
  const signature = createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update(body);
  return `${body}.${signature.digest("base64url")}`;
}

/** Inserts receipts straight into Postgres for the user's personal workspace (no OCR involved). */
export async function seedReceipts(email: string, merchants: string[]) {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    const [owner] = await sql<{ user_id: string; organization_id: string }[]>`
      select u.id as user_id, m.organization_id
      from "user" u join member m on m.user_id = u.id
      where u.email = ${email} limit 1`;
    if (!owner) throw new Error(`no workspace for ${email}`);
    const ids: string[] = [];
    for (const merchant of merchants) {
      const [row] = await sql<{ id: string }[]>`
        insert into receipts (organization_id, user_id, merchant, receipt_date, category,
                              currency, subtotal, tax, total, confidence, status)
        values (${owner.organization_id}, ${owner.user_id}, ${merchant}, '2026-10-01', 'Groceries',
                'USD', 10.00, 0.80, 10.80, 0.95, 'completed')
        returning id`;
      await sql`insert into receipt_items (receipt_id, name, quantity, unit_price, total_price)
                values (${row!.id}, 'Test item', 1, 10.00, 10.00)`;
      ids.push(row!.id);
    }
    return ids;
  } finally {
    await sql.end();
  }
}

/**
 * Free scans used, written to the usage ledger. `month`: at the start of this UTC month, so
 * neither the day limit nor the shared Free pool sees them. `today`: now.
 */
export const addScans = (email: string, count: number, when: "month" | "today") =>
  query(async (sql) => {
    const [owner] = await sql<{ user_id: string; organization_id: string }[]>`
      select u.id as user_id, m.organization_id
      from "user" u join member m on m.user_id = u.id
      where u.email = ${email} limit 1`;
    const at =
      when === "month" ? sql`date_trunc('month', now(), 'UTC') + interval '1 minute'` : sql`now()`;
    // Each with a successful model call: an old round without one no longer counts as in flight.
    await sql`
      with rounds as (
        insert into ocr_rounds (receipt_id, organization_id, user_id, round, plan, created_at)
        select gen_random_uuid(), ${owner!.organization_id}, ${owner!.user_id}, 1, 'free', ${at}
        from generate_series(1, ${count})
        returning receipt_id, organization_id, user_id, created_at
      )
      insert into ocr_calls (receipt_id, organization_id, user_id, round, step, model, status, latency_ms, created_at)
      select receipt_id, organization_id, user_id, 1, 1, 'fixture', 'ok', 100, created_at from rounds`;
  });

/** The code an authenticator app would show now for a base32 key (RFC 6238, as the app uses). */
export const totpCode = (key: string) => totpFromBase32(key);

/**
 * Adding a factor asks for a fresh check, which for an account with no factor is an emailed code.
 * The e2e build has no mailer, so the check is recorded on the user's sessions directly, as if it
 * had passed. Integration tests cover the emailed code itself.
 */
export async function markSteppedUp(email: string) {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update session set step_up_at = now(), step_up_method = 'email'
              where user_id = (select id from "user" where email = ${email})`;
  } finally {
    await sql.end();
  }
}

/**
 * Turns on two-step sign-in from Settings → Security the way a person does: password, read the
 * manual key off the page, enter a code, tick "saved" for the backup codes. Returns the key and
 * the backup codes.
 */
export async function enrolAuthenticator(page: Page, email: string) {
  await markSteppedUp(email);
  await openPage(page, "/app/settings/security");
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const key = (await page.getByTestId("totp-key").textContent())!.replace(/\s/g, "");
  // The sixth digit turns it on.
  await page.getByLabel("Enter the 6-digit code it shows").pressSequentially(totpFromBase32(key));
  const list = page.getByRole("list", { name: "Backup codes" });
  await expect(list).toBeVisible();
  const backupCodes = (await list.getByRole("listitem").allTextContents()).map((c) => c.trim());
  await page.getByLabel("I've saved these codes somewhere safe").check();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Two-step sign-in is on.")).toBeVisible();
  return { key, backupCodes };
}

/**
 * Admins must have a factor and prove it once per session (enforced in production mode, which
 * e2e runs in): enrol, then pass the "Confirm it's you to open Admin" page.
 */
export async function verifiedAdmin(page: Page, email: string) {
  const { key } = await enrolAuthenticator(page, email);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/app\/settings\/security\/verify/);
  await page.getByLabel("Code from your app").pressSequentially(totpFromBase32(key));
  await expect(page).toHaveURL(/\/admin$/);
  return { key };
}

/** Uploads what the review sheet shows; its primary button names the count. */
export async function uploadFromReview(page: Page) {
  const review = page.getByRole("dialog", { name: "Review photos" });
  await review.getByRole("button", { name: /^Upload( \d+ receipts)?$/ }).click();
}
