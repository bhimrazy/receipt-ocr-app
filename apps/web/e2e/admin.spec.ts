import { expect, test, type Browser } from "@playwright/test";
import postgres from "postgres";
import {
  openPage,
  PASSWORD,
  signIn,
  signOut,
  signUp,
  uniqueEmail,
  verifiedAdmin,
  waitForAuthForm,
  waitForHydrated,
} from "./helpers";

async function sql<T>(run: (db: postgres.Sql) => Promise<T>) {
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

/** Sign-up is rate-limited per client IP, so each context gets its own address. */
const freshContext = (browser: Browser) =>
  browser.newContext({
    extraHTTPHeaders: {
      "x-forwarded-for": `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`,
    },
  });

/** A signed-up customer in their own browser context, signed out again. */
async function customer(browser: Browser, tag: string) {
  const context = await freshContext(browser);
  const page = await context.newPage();
  const email = uniqueEmail(tag);
  await signUp(page, email);
  await openPage(page, "/app");
  await signOut(page);
  return { email, page, context };
}

async function adminPage(browser: Browser) {
  const context = await freshContext(browser);
  const page = await context.newPage();
  const email = uniqueEmail("admin");
  await signUp(page, email);
  await sql((db) => db`update "user" set role = 'admin' where email = ${email}`);
  await verifiedAdmin(page, email);
  return { email, page, context };
}

test("admin finds a user, bans them with a reason, and the audit log shows it", async ({
  browser,
}) => {
  const target = await customer(browser, "banned");
  const admin = await adminPage(browser);
  const { page } = admin;

  await page.goto("/admin/users");
  await page.getByRole("searchbox", { name: "Search users by name or email" }).fill(target.email);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/q=/);
  const row = page.getByRole("link", { name: "E2E User" });
  await expect(row).toHaveCount(1);
  await expect(page.getByRole("table").getByText(target.email)).toBeVisible();
  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("E2E User");

  const reason = `Spam uploads ${Date.now()}`;
  await page.getByRole("button", { name: "Ban user" }).click();
  const dialog = page.getByRole("dialog", { name: `Ban ${target.email}?` });
  await dialog.getByText("7 days").click();
  await dialog.getByLabel("Reason").fill(reason);
  await dialog.getByRole("button", { name: "Ban user" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("status").getByText(/^Banned until/)).toBeVisible();
  await expect(page.getByText(`Reason: ${reason}`).first()).toBeVisible();
  const activity = page.getByRole("region", { name: "Admin activity on this account" });
  await expect(activity.getByText("Banned user")).toBeVisible();
  await expect(activity.getByText(reason)).toBeVisible();
  await expect(activity.getByText(`By ${admin.email}`)).toBeVisible();

  await page.goto(`/admin/audit?q=${encodeURIComponent(reason)}`);
  await expect(page.getByText("Banned user")).toBeVisible();
  await expect(page.getByRole("link", { name: target.email })).toBeVisible();

  // Customer side: the banned user is refused with a plain message.
  await target.page.goto("/sign-in");
  await waitForAuthForm(target.page);
  await target.page.getByLabel("Email").fill(target.email);
  await target.page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await target.page.getByRole("button", { name: "Sign in" }).click();
  await expect(target.page.getByText(/This account is suspended/)).toBeVisible();

  await target.context.close();
  await admin.context.close();
});

test("signing a user out everywhere mentions trusted devices only when it applies", async ({
  browser,
}) => {
  const target = await customer(browser, "everywhere");
  await signIn(target.page, target.email);
  const { page, context } = await adminPage(browser);
  const [row] = await sql(
    (db) => db<{ id: string }[]>`select id from "user" where email = ${target.email}`,
  );
  await page.goto(`/admin/users/${row!.id}`);
  const everywhere = page.getByRole("button", { name: "Sign out everywhere" });
  const all = page.getByRole("alertdialog", { name: "Sign this user out everywhere?" });
  const trust = page.getByText("Trusted devices will be asked for a two-step code again.");
  await waitForHydrated(everywhere);
  await everywhere.click();
  await expect(all).toBeVisible();
  await expect(trust).toHaveCount(0);

  await sql((db) => db`update "user" set two_factor_enabled = true where email = ${target.email}`);
  await page.reload();
  const one = page.getByRole("button", { name: /^Sign out .+, started / });
  await waitForHydrated(one);
  await one.click();
  await expect(page.getByRole("alertdialog", { name: "Sign out this device?" })).toBeVisible();
  await expect(trust).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  await everywhere.click();
  await expect(all).toContainText("Trusted devices will be asked for a two-step code again.");
  await all.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByText("Signed out every device").first()).toBeVisible();
  await expect(page.getByText("Not signed in on any device.")).toBeVisible();

  await target.context.close();
  await context.close();
});

test("plan limits saved by an admin show on the customer's billing page", async ({ browser }) => {
  const target = await customer(browser, "limits");
  const admin = await adminPage(browser);
  const { page } = admin;
  const before = await sql(
    (db) => db<{ value: unknown }[]>`select value from app_settings where key = 'plans'`,
  );

  try {
    await page.goto("/admin/settings");
    const perDay = page.getByRole("group", { name: "Receipts a day" }).getByLabel("Free plan");
    await perDay.fill("17");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("Saved the plan limits")).toBeVisible();

    await page.goto("/admin/audit?type=settings");
    await expect(page.getByText("Changed plan limits").first()).toBeVisible();
    await expect(page.getByText(/Free: \d+ → 17 a day/).first()).toBeVisible();

    await signIn(target.page, target.email);
    await target.page.goto("/app/settings/billing");
    await expect(
      target.page.getByText(/^\d+ a month · 17 a day · \d+ members · [\d.]+ (MB|GB) storage$/),
    ).toBeVisible();
  } finally {
    // Other tests expect the defaults: put back whatever was there.
    await sql((db) =>
      before[0]
        ? db`update app_settings set value = ${db.json(before[0].value as never)} where key = 'plans'`
        : db`delete from app_settings where key = 'plans'`,
    );
    await target.context.close();
    await admin.context.close();
  }
});

test("admin closes a support message, finds it under Closed, and the audit log shows it", async ({
  browser,
}) => {
  const sender = `E2E Sender ${Date.now()}`;
  await sql(
    (db) => db`insert into support_messages (submission_id, kind, source, name, email, message)
      values (gen_random_uuid(), 'question', 'public', ${sender}, ${uniqueEmail("support")}, 'How do I export to CSV?')`,
  );
  const admin = await adminPage(browser);
  const { page } = admin;
  try {
    await expect(page.getByRole("link", { name: /Support, waiting/ })).toBeVisible();

    await page.goto("/admin/support");
    await page.getByRole("searchbox", { name: /Search support messages/ }).fill(sender);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const message = page.getByRole("article", { name: sender });
    await expect(message.getByText("How do I export to CSV?")).toBeVisible();
    await expect(message.getByRole("link", { name: "Reply by email" })).toHaveAttribute(
      "href",
      /^mailto:/,
    );

    await message.getByRole("button", { name: `Close: message from ${sender}` }).click();
    await expect(message).toBeHidden();

    await page.goto(`/admin/support?status=closed&q=${encodeURIComponent(sender)}`);
    const reopen = page
      .getByRole("article", { name: sender })
      .getByRole("button", { name: `Reopen: message from ${sender}` });
    await expect(reopen).toBeVisible();
    await expect(reopen).toHaveAccessibleDescription(
      "Reopening restarts the 12-month retention clock.",
    );

    await page.goto("/admin/audit?type=support");
    await expect(page.getByText("Changed support message status").first()).toBeVisible();
    await expect(page.getByText("New → Closed").first()).toBeVisible();
  } finally {
    await sql((db) => db`delete from support_messages where name = ${sender}`);
    await admin.context.close();
  }
});

test("an admin without two-step sign-in is sent to Security first", async ({ page }) => {
  const email = uniqueEmail("admin-no-2fa");
  await signUp(page, email);
  await sql((db) => db`update "user" set role = 'admin' where email = ${email}`);
  await page.goto("/admin/users");
  await expect(page).toHaveURL(/\/app\/settings\/security\?required=admin/);
  await expect(page.getByText("Admin accounts must use two-step sign-in.")).toBeVisible();
});

test("non-admins get a 404 for the admin area", async ({ page }) => {
  await signUp(page, uniqueEmail("not-admin"));
  const response = await page.goto("/admin/users");
  expect(response?.status()).toBe(404);
});
