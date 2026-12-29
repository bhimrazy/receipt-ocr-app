import { type ChildProcess, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import postgres from "postgres";
import {
  giveFreshClientIp,
  PASSWORD,
  uniqueEmail,
  waitForAuthForm,
  waitForHydrated,
} from "./helpers";

// The suite's own server runs with confirmation off (no mailer), so this file starts a second one
// from the same build with it on. E2E_CONFIRM_BASE_URL points it at a server already running.
const running = process.env.E2E_CONFIRM_BASE_URL;
const base = running ?? "http://localhost:3014";
let server: ChildProcess | undefined;

// One worker, so one server on the port.
test.describe.configure({ mode: "default" });
test.use({ baseURL: base });

test.beforeAll(async () => {
  if (running) return;
  test.setTimeout(90_000);
  server = spawn("bun", ["run", "start"], {
    // Its own process group: `bun run` forks next, and both have to stop.
    detached: true,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      PORT: new URL(base).port,
      BETTER_AUTH_URL: base,
      AUTH_REQUIRE_EMAIL_VERIFICATION: "true",
    },
  });
  await expect
    .poll(
      () =>
        fetch(`${base}/sign-in`).then(
          (res) => res.status,
          () => 0,
        ),
      { timeout: 60_000 },
    )
    .toBe(200);
});

test.afterAll(() => {
  if (server?.pid) process.kill(-server.pid);
});

async function query<T>(run: (sql: postgres.Sql) => Promise<T>) {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

const confirmed = (email: string) =>
  query(async (sql) => {
    const [row] = await sql`select email_verified from "user" where email = ${email}`;
    return row?.email_verified as boolean | undefined;
  });

/** The link the confirmation email carries, signed as Better Auth signs it: no mail is sent here. */
async function confirmationLink(email: string, lifetime = 3600) {
  const [row] = await query((sql) => sql`select id from "user" where email = ${email}`);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "HS256" })}.${part({ email, userId: row!.id, iat, exp: iat + lifetime })}`;
  const signature = createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update(body);
  const token = `${body}.${signature.digest("base64url")}`;
  return `/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent("/sign-in?link=1")}`;
}

async function signUpUnconfirmed(page: Page, email: string) {
  await giveFreshClientIp(page);
  await page.goto("/sign-up");
  await waitForAuthForm(page);
  await page.getByLabel("Name").fill("E2E User");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeFocused();
}

test("a link opened in another browser confirms only once a password is saved", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("confirm-other");
  await signUpUnconfirmed(page, email);
  const link = await confirmationLink(email);

  const context = await browser.newContext({ baseURL: base });
  const other = await context.newPage();
  await other.goto(link);
  await expect(other).toHaveURL(/\/confirm-email\?token=/);
  await expect(other.getByLabel("Email")).toHaveValue(email);
  expect(await confirmed(email)).toBe(false);

  const save = other.getByRole("button", { name: "Save and continue" });
  await waitForHydrated(save);
  const password = other.getByLabel("Password", { exact: true });
  await password.fill("short");
  await save.click();
  await expect(password).toBeFocused();
  expect(await confirmed(email)).toBe(false);

  await password.fill("chosen-password-456");
  await save.click();
  await expect(other).toHaveURL(/\/app(\/|\?|$)/);
  expect(await confirmed(email)).toBe(true);
  await context.close();

  // The browser that signed up opens the same link, now used.
  await page.goto(link);
  await expect(page.getByText("This email is already confirmed.")).toBeVisible();
});

test("an expired link in the browser that signed up asks for no password, and the next one signs in", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Too long for the rest of its line on a phone, and no hyphen to break at.
  const email = `samantha.tester.${Math.random().toString(36).slice(2, 7)}@example.com`;
  await signUpUnconfirmed(page, email);

  await page.goto(await confirmationLink(email, -60));
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeFocused();
  await expect(page.locator("input")).toHaveCount(0);
  // An address that fits on a line of its own isn't cut in two.
  const address = page.getByText(email, { exact: true });
  expect(await address.evaluate((el) => el.getClientRects().length)).toBe(1);

  await page.goto(await confirmationLink(email));
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
  expect(await confirmed(email)).toBe(true);
});
