import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { signIn, signUp, uniqueEmail, waitForHydrated } from "./helpers";

const ENDPOINT = "**/api/auth/revoke-other-sessions";

async function sql<T>(run: (db: postgres.Sql) => Promise<T>) {
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

const section = (page: Page) => page.getByRole("region", { name: "Other devices" });
const trigger = (page: Page) =>
  section(page).getByRole("button", { name: "Sign out other devices" });

async function openDialog(page: Page) {
  await waitForHydrated(trigger(page));
  await trigger(page).click();
  const dialog = page.getByRole("alertdialog", { name: "Sign out other devices?" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("signs out the other browser and keeps this one", async ({ page, browser }) => {
  const email = uniqueEmail("others");
  await signUp(page, email);
  const elsewhere = await browser.newContext();
  const other = await elsewhere.newPage();
  await signIn(other, email);

  await page.goto("/app/settings/security");
  const dialog = await openDialog(page);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Sign out other devices" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Signed out other devices").first()).toBeVisible();
  await expect(trigger(page)).toBeFocused();

  await other.goto("/app/settings/security");
  await expect(other).toHaveURL(/\/sign-in/);
  await page.reload();
  await expect(trigger(page)).toBeVisible();
  await elsewhere.close();
});

test("a failure stays in the dialog, and trying again works", async ({ page }) => {
  await signUp(page, uniqueEmail("others-fail"));
  await page.goto("/app/settings/security");
  const dialog = await openDialog(page);
  const confirm = dialog.getByRole("button", { name: "Sign out other devices" });

  await page.route(ENDPOINT, (route) => route.fulfill({ status: 500, body: "" }));
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Some devices may still be signed in. Try again.",
  );
  await page.unroute(ENDPOINT);
  await page.route(ENDPOINT, (route) => route.abort());
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't reach the server.");
  await page.unroute(ENDPOINT);

  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Signed out other devices").first()).toBeVisible();
});

test("mentions a password, passkeys and two-step codes only where they apply", async ({ page }) => {
  const email = uniqueEmail("others-copy");
  await signUp(page, email);
  await page.goto("/app/settings/security");
  const password = section(page).getByText("change it too");
  const code = page.getByText("you'll need your authenticator app");
  const passkey = section(page).getByText("If the lost device had a passkey, remove it too.");
  await expect(password).toBeVisible();
  await expect(passkey).toHaveCount(0);
  await openDialog(page);
  await expect(code).toHaveCount(0);

  await sql((db) => db`update "user" set two_factor_enabled = true where email = ${email}`);
  await page.reload();
  await openDialog(page);
  await expect(code).toBeVisible();

  await sql(
    (
      db,
    ) => db`insert into passkey (id, name, user_id, public_key, credential_id, counter, device_type, backed_up)
               select ${email}, 'Work laptop', id, 'key', ${email}, 0, 'multiDevice', true
               from "user" where email = ${email}`,
  );
  // Google and GitHub sign-ins aren't asked for a code.
  await sql(
    (db) => db`update account set provider_id = 'google', password = null
               where user_id = (select id from "user" where email = ${email})`,
  );
  await page.reload();
  await expect(passkey).toBeVisible();
  await openDialog(page);
  await expect(password).toHaveCount(0);
  await expect(code).toHaveCount(0);
});

test("an admin viewing the account sees no button", async ({ page }) => {
  const email = uniqueEmail("others-viewed");
  await signUp(page, email);
  await page.goto("/app/settings/security");
  await expect(trigger(page)).toBeVisible();

  // The session as it would be had an admin started it.
  await sql(async (db) => {
    const id = `e2e-admin-${Date.now()}`;
    await db`insert into "user" (id, name, email, role)
             values (${id}, 'E2E Admin', ${uniqueEmail("others-admin")}, 'admin')`;
    await db`update session set impersonated_by = ${id}
             where user_id = (select id from "user" where email = ${email})`;
  });
  await page.reload();
  await expect(section(page)).toContainText(
    "Only the account holder can sign out their other devices.",
  );
  await expect(section(page).getByRole("button")).toHaveCount(0);
});
