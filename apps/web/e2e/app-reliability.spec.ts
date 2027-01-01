import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import {
  openHome,
  PASSWORD,
  seedReceipts,
  signUp,
  uniqueEmail,
  waitForAuthForm,
  waitForHydrated,
} from "./helpers";

const OFFLINE = "Couldn't reach the server. Check your connection and try again.";
const receipt = path.join(import.meta.dirname, "../../../packages/bench/fixtures/npr-lakh.png");

test.beforeEach(async ({ context }) => {
  const octet = () => Math.floor(Math.random() * 255);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
});

test("a sign-in that never reaches the server says so and can be sent again", async ({ page }) => {
  await page.route("**/api/auth/sign-in/email", (route) => route.abort("internetdisconnected"));
  await page.goto("/sign-in");
  await waitForAuthForm(page);
  await page.getByLabel("Email").fill(uniqueEmail("offline-sign-in"));
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await submit.click();
  await expect(page.getByText(OFFLINE)).toBeVisible();
  await expect(submit).toBeEnabled();
});

test("a failed sign-out keeps the user signed in and says why", async ({ page }) => {
  await signUp(page, uniqueEmail("offline-sign-out"));
  await openHome(page);
  await page.route("**/api/auth/sign-out", (route) => route.abort("internetdisconnected"));
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(
    "Couldn't sign out",
  );
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(OFFLINE);
  await expect(page).toHaveURL(/\/app/);

  await page.unroute("**/api/auth/sign-out");
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
});

test("a double-click on sign-out sends one request", async ({ page }) => {
  await signUp(page, uniqueEmail("double-sign-out"));
  await openHome(page);
  let requests = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).dblclick();
  await expect(page).toHaveURL("/");
  expect(requests).toBe(1);
});

test("a delete link survives a request that never reaches the server", async ({ page }) => {
  await signUp(page, uniqueEmail("offline-delete"));
  await page.route("**/api/auth/delete-user**", (route) => route.abort("internetdisconnected"));
  await page.goto(`/app/settings/delete-account?token=${"a".repeat(32)}`);
  const remove = page.getByRole("button", { name: "Delete my account" });
  await waitForHydrated(remove);
  await remove.click();
  await expect(page.getByText(OFFLINE)).toBeVisible();
  await expect(remove).toBeEnabled();
  await expect(page.getByRole("link", { name: "Request a new link" })).toHaveCount(0);
});

test("a delete link isn't used up when the session has ended", async ({ page }) => {
  await signUp(page, uniqueEmail("signed-out-delete"));
  await page.goto(`/app/settings/delete-account?token=${"a".repeat(32)}`);
  const remove = page.getByRole("button", { name: "Delete my account" });
  await waitForHydrated(remove);
  await page.context().clearCookies();
  await remove.click();
  await expect(page.getByText("You're signed out in this browser.")).toBeVisible();
  await expect(remove).toBeEnabled();
  await expect(page.getByRole("link", { name: "Request a new link" })).toHaveCount(0);
});

async function holdUploads(page: Page, count: number) {
  // Uploads never answer, so two stay in flight and the rest wait their turn.
  await page.route("**/api/receipts", (route) =>
    route.request().method() === "POST" ? undefined : route.continue(),
  );
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page
    .locator('[data-ready] input[type="file"][multiple]')
    .first()
    .setInputFiles(Array.from({ length: count }, () => receipt));
  const review = page.getByRole("dialog", { name: "Review photos" });
  await review.getByRole("button", { name: `Upload ${count} receipts` }).click();
  await expect(page.getByRole("button", { name: "Uploading…" })).toBeVisible();
}

test("leaving mid-batch asks before dropping the files still waiting", async ({ page }) => {
  await signUp(page, uniqueEmail("leave-guard"));
  await page.goto("/app");
  await holdUploads(page, 3);

  const receiptsLink = page.getByRole("link", { name: "Receipts", exact: true }).first();
  await receiptsLink.click();
  const confirm = page.getByRole("alertdialog", { name: "Leave and drop 1 receipt?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Stay on this page" }).click();
  await expect(page).toHaveURL(/\/app$/);

  await receiptsLink.click();
  await confirm.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test("signing out mid-batch asks before dropping the files still waiting", async ({ page }) => {
  await signUp(page, uniqueEmail("leave-guard-sign-out"));
  await page.goto("/app");
  await holdUploads(page, 3);

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Sign out and drop 1 receipt?" });
  await confirm.getByRole("button", { name: "Stay on this page" }).click();
  await expect(confirm).toBeHidden();
  await expect(page).toHaveURL(/\/app$/);

  // The menu may still be open behind the dialog; close it so the next open starts clean.
  const signOut = page.getByRole("menuitem", { name: "Sign out" });
  await page.keyboard.press("Escape");
  await expect(signOut).toBeHidden();
  await page.getByRole("button", { name: "Account menu" }).click();
  await signOut.click();
  await confirm.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
});

test("switching workspace on a receipt page lands on the receipts list", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("switch-from-receipt");
  await signUp(page, email);
  const [receiptId] = await seedReceipts(email, ["Corner Shop"]);

  // A second workspace: another user's, which this user then joins.
  const ownerEmail = uniqueEmail("switch-owner");
  const ownerContext = await browser.newContext();
  await signUp(await ownerContext.newPage(), ownerEmail);
  await ownerContext.close();
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    const [shared] = await sql<{ organization_id: string }[]>`
      select m.organization_id from member m join "user" u on u.id = m.user_id
      where u.email = ${ownerEmail}`;
    await sql`update organization set name = 'Shared books' where id = ${shared!.organization_id}`;
    await sql`
      insert into member (id, organization_id, user_id, role)
      select gen_random_uuid()::text, ${shared!.organization_id}, id, 'member'
      from "user" where email = ${email}`;
  } finally {
    await sql.end();
  }

  await page.goto(`/app/receipts/${receiptId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Corner Shop" })).toBeVisible();
  await waitForHydrated(page.getByRole("button", { name: /Switch workspace$/ }));
  await page.getByRole("button", { name: /Switch workspace$/ }).click();
  await page.getByRole("menuitem", { name: "Shared books" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(page.getByText("This page could not be found")).toHaveCount(0);
});
