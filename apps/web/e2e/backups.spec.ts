import { expect, test, type Browser } from "@playwright/test";
import postgres from "postgres";
import { signUp, uniqueEmail, verifiedAdmin } from "./helpers";

/**
 * Admin, Settings, Database backups. CI and scripts/test.sh set the backup bucket (RustFS) but no
 * GitHub token, so the page works and Back up now explains why it can't run. Runs are seeded by
 * SQL: no workflow runs here (the round trip itself is packages/core's runner.int.test.ts).
 */
test.describe.configure({ mode: "serial" });

async function sql<T>(run: (db: postgres.Sql) => Promise<T>) {
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

async function adminPage(browser: Browser) {
  const context = await browser.newContext({
    extraHTTPHeaders: {
      "x-forwarded-for": `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`,
    },
  });
  const page = await context.newPage();
  const email = uniqueEmail("backup-admin");
  await signUp(page, email);
  await sql((db) => db`update "user" set role = 'admin' where email = ${email}`);
  await verifiedAdmin(page, email);
  return { email, page };
}

/** A good scheduled copy from an hour ago (after any due slot), and an older manual one past its 1-day lock. */
async function seedRuns() {
  await sql(async (db) => {
    await db`delete from backup_runs`;
    await db`delete from app_settings where key = 'backups'`;
    await db`insert into backup_runs (trigger, tier, status, requested_at, started_at, finished_at,
        object_key, encrypted_bytes, encrypted_sha256, drill_result, expires_at, locked_until)
      values
      ('schedule', 'daily', 'succeeded', now() - interval '70 minutes', now() - interval '70 minutes',
        now() - interval '70 minutes' + interval '3 minutes', 'daily/e2e/a.dump.age', 4210000,
        repeat('a', 64), 'passed', now() + interval '6 days', now() + interval '6 days'),
      ('manual', 'manual', 'succeeded', now() - interval '3 days', now() - interval '3 days',
        now() - interval '3 days' + interval '3 minutes', 'manual/e2e/b.dump.age', 4190000,
        repeat('b', 64), 'passed', now() + interval '4 days', now() - interval '2 days')`;
  });
}

test.afterAll(async () => {
  await sql(async (db) => {
    await db`delete from backup_runs`;
    await db`delete from app_settings where key = 'backups'`;
  });
});

test("admin turns scheduled backups on and off, confirmed each time, and it is audited", async ({
  browser,
}) => {
  await seedRuns();
  const { page } = await adminPage(browser);
  await page.goto("/admin/settings");
  const summary = page.getByRole("region", { name: "Database backups" });
  await expect(summary.getByText("Off", { exact: true })).toBeVisible();
  await summary.getByRole("link", { name: "Open Database backups" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Database backups" })).toBeVisible();
  await expect(page.getByText("Scheduled backups are off", { exact: true })).toBeVisible();

  // Without a GitHub token, the reason is visible text tied to the disabled button.
  const backUp = page.getByRole("button", { name: "Back up now" });
  await expect(backUp).toBeDisabled();
  await expect(backUp).toHaveAccessibleDescription(/BACKUP_GITHUB_TOKEN/);

  const schedule = page.getByRole("region", { name: "Schedule" });
  await schedule.getByRole("button", { name: "Turn on" }).click();
  const on = page.getByRole("alertdialog", { name: "Turn on scheduled backups?" });
  await on.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText("Scheduled backups are on.")).toBeVisible();
  await expect(page.getByText(/^On\. Next run/)).toBeVisible();
  await expect(page.getByText(/^Last good backup 1 hour ago$/)).toBeVisible();

  await expect(on).toBeHidden();
  await schedule.getByRole("button", { name: "Turn off" }).click();
  const off = page.getByRole("alertdialog", { name: "Turn off scheduled backups?" });
  await off.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("Off. Nothing runs on a schedule.")).toBeVisible();

  await page.goto("/admin/audit?type=backup");
  await expect(page.getByText("Changed scheduled backups").first()).toBeVisible();
});

test("admin deletes a manual copy; scheduled copies have no Delete", async ({ browser }) => {
  await seedRuns();
  const { page } = await adminPage(browser);
  await page.goto("/admin/settings/backups");
  await expect(page.getByRole("link", { name: "Kept copies (2)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const table = page.getByRole("table", { name: "Backups, newest first" });
  await expect(table.getByRole("button", { name: /^Download the backup of/ })).toHaveCount(2);
  const remove = table.getByRole("button", { name: /^Delete the manual backup of/ });
  await expect(remove).toHaveCount(1);

  await remove.click();
  const dialog = page.getByRole("alertdialog", { name: /^Delete the manual backup of/ });
  await dialog.getByRole("button", { name: "Delete backup" }).click();
  await expect(page.getByText(/^Deleted the backup of/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Kept copies (1)" })).toBeVisible();

  await page.getByRole("link", { name: "Last 30 runs" }).click();
  await expect(page).toHaveURL(/show=all/);
  await expect(table.getByText("Deleted", { exact: true })).toBeVisible();

  // No sideways scroll on a phone, and the list replaces the table.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/settings/backups?show=all");
  await expect(page.getByRole("list", { name: "Backups, newest first" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("non-admins get a 404 on the backups page", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signUp(page, uniqueEmail("backup-user"));
  const response = await page.goto("/admin/settings/backups");
  expect(response?.status()).toBe(404);
});
