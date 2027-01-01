import { expect, test } from "@playwright/test";
import postgres from "postgres";
import {
  enrolAuthenticator,
  seedReceipts,
  signUp,
  totpCode,
  uniqueEmail,
  waitForHydrated,
} from "./helpers";

// Sign-up is limited per client IP; give every test (and retry) its own address.
test.beforeEach(async ({ context }) => {
  const octet = () => Math.floor(Math.random() * 255);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
});

test("sort, page size, select across pages and delete in bulk on desktop", async ({ page }) => {
  const email = uniqueEmail("bulk");
  await signUp(page, email);
  const merchants = Array.from({ length: 27 }, (_, i) => `Shop ${String(i + 1).padStart(2, "0")}`);
  await seedReceipts(email, merchants);

  await page.goto("/app/receipts");
  const pagination = page.getByRole("navigation", { name: "Pagination" });
  await expect(pagination).toContainText("1–25 of 27");

  // Sort by merchant, A to Z, kept in the URL.
  await waitForHydrated(page.getByRole("link", { name: /^Merchant/ }));
  await page.getByRole("link", { name: /^Merchant/ }).click();
  await expect(page).toHaveURL(/sort=merchant&dir=asc/);
  const table = page.getByRole("table");
  await expect(table.locator("tbody").getByRole("link").first()).toHaveText("Shop 01");

  // Tick a row, go to page 2, tick another: both stay selected.
  await page.getByRole("checkbox", { name: "Select Shop 01" }).check();
  await pagination.getByRole("link", { name: "Next" }).click();
  await expect(pagination).toContainText("26–27 of 27");
  await page.getByRole("checkbox", { name: "Select Shop 27" }).check();
  const bar = page.getByRole("toolbar", { name: "Selected receipts" });
  await expect(bar).toContainText("2 receipts selected");

  await bar.getByRole("button", { name: "Delete" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete 2 receipts?" });
  await expect(confirm).toContainText("Their photos are deleted too. This can't be undone.");
  await confirm.getByRole("button", { name: "Delete 2 receipts" }).click();
  await expect(page.getByText("Deleted 2 receipts")).toBeVisible();
  await expect(page.getByText("25 receipts in this workspace")).toBeVisible();

  // A search, then the whole page: Shop 10 to Shop 19.
  await page.getByLabel("Search receipts").fill("Shop 1");
  await expect(page).toHaveURL(/q=Shop/);
  await expect(pagination).toContainText("1–10 of 10");
  await page.getByRole("checkbox", { name: "Select all on this page" }).check();
  await expect(bar).toContainText("10 receipts selected");
  await bar.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete 10 receipts?" })
    .getByRole("button", { name: "Delete 10 receipts" })
    .click();
  await expect(page.getByText("Deleted 10 receipts")).toBeVisible();
  await expect(page.getByText("No receipts match")).toBeVisible();
});

test("the row menu, then delete all that match a filter across pages after confirming", async ({
  page,
}) => {
  const email = uniqueEmail("bulk-all");
  await signUp(page, email);
  const { key } = await enrolAuthenticator(page, email);
  await seedReceipts(email, [...Array.from({ length: 30 }, (_, i) => `Cafe ${i + 1}`), "Hardware"]);
  await page.goto("/app/receipts");

  // One row's menu deletes just that receipt.
  await page.getByRole("button", { name: "Actions for Cafe 30" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete this receipt?" })
    .getByRole("button", { name: "Delete receipt" })
    .click();
  await expect(page.getByText("Deleted 1 receipt")).toBeVisible();
  await expect(page.getByText("30 receipts in this workspace")).toBeVisible();

  // 29 cafes match the search, over two pages: select them all and delete them.
  await page.goto("/app/receipts?q=Cafe");
  await expect(page.getByRole("navigation", { name: "Pagination" })).toContainText("1–25 of 29");
  await page.getByRole("checkbox", { name: "Select all on this page" }).check();
  await page.getByRole("button", { name: "Select all 29 receipts that match" }).click();
  await expect(page.getByRole("button", { name: "Clear selection" })).toBeVisible();
  const bar = page.getByRole("toolbar", { name: "Selected receipts" });
  await expect(bar).toContainText("29 receipts selected");
  await bar.getByRole("button", { name: "Delete" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete 29 receipts?" });
  const confirmButton = confirm.getByRole("button", { name: "Delete 29 receipts" });
  await confirmButton.click();

  // More than a page asks to confirm it's you. Cancelling goes back with nothing deleted.
  const stepUp = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(stepUp).toContainText(
    "We check it's you before deleting 29 receipts. They're deleted as soon as you confirm.",
  );
  await expect(stepUp.getByLabel(/^Code from your app/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(stepUp).toBeHidden();
  await expect(confirm.getByRole("alert")).toHaveText(
    "Nothing was deleted. Confirm it's you to continue.",
  );
  const back = confirm.getByRole("button", { name: "Cancel" });
  await expect(back).toBeFocused();
  await back.click();
  await expect(confirm).toBeHidden();
  await expect(bar).toContainText("29 receipts selected");
  await expect(page).toHaveURL(/q=Cafe/);

  // Confirming deletes them without asking about the receipts again.
  await bar.getByRole("button", { name: "Delete" }).click();
  await confirmButton.click();
  await stepUp.getByLabel(/^Code from your app/).pressSequentially(totpCode(key));
  await expect(page.getByText("Deleted 29 receipts")).toBeVisible();
  await expect(page.getByText("No receipts match")).toBeVisible();

  // Only what matched went.
  await page.goto("/app/receipts");
  await expect(page.getByText("1 receipt in this workspace")).toBeVisible();
  await expect(page.getByRole("table").getByRole("link", { name: "Hardware" })).toBeVisible();
});

test("past 100 receipts in a day, deleting from the receipt page asks once", async ({ page }) => {
  const email = uniqueEmail("delete-total");
  await signUp(page, email);
  const { key } = await enrolAuthenticator(page, email);
  await seedReceipts(email, ["Bakery", "Cafe"]);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`insert into app_rate_limits (key, count, window_start)
              select 'receipt-delete:' || id, 100, ${Date.now()} from "user" where email = ${email}`;
  } finally {
    await sql.end();
  }

  await page.goto("/app/receipts");
  await page.getByRole("table").getByRole("link", { name: "Bakery" }).click();
  const more = page.getByRole("button", { name: "More actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Delete receipt" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete the Bakery receipt?" });
  const confirmButton = confirm.getByRole("button", { name: "Delete receipt" });
  await confirmButton.click();

  const stepUp = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(stepUp).toContainText(
    "You're about to pass 100 deleted receipts in a day, so we check it's you. This receipt is deleted as soon as you confirm.",
  );
  await page.keyboard.press("Escape");
  await expect(confirm.getByRole("alert")).toHaveText(
    "Nothing was deleted. Confirm it's you to continue.",
  );
  await expect(confirm.getByRole("button", { name: "Keep receipt" })).toBeFocused();

  await confirmButton.click();
  await stepUp.getByLabel(/^Code from your app/).pressSequentially(totpCode(key));
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(page.getByText("Deleted the receipt")).toBeVisible();

  // The next one goes without asking.
  await page.getByRole("table").getByRole("link", { name: "Cafe" }).click();
  await more.click();
  await page.getByRole("menuitem", { name: "Delete receipt" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete the Cafe receipt?" })
    .getByRole("button", { name: "Delete receipt" })
    .click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(stepUp).toBeHidden();
});

test("an admin with no second factor leaves the check for Security settings", async ({ page }) => {
  const email = uniqueEmail("bulk-admin");
  await signUp(page, email);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update "user" set role = 'admin' where email = ${email}`;
  } finally {
    await sql.end();
  }
  await seedReceipts(
    email,
    Array.from({ length: 26 }, (_, i) => `Shop ${i + 1}`),
  );
  await page.goto("/app/receipts");
  await waitForHydrated(page.getByRole("checkbox", { name: "Select all on this page" }));
  await page.getByRole("checkbox", { name: "Select all on this page" }).check();
  await page.getByRole("button", { name: "Select all 26 receipts that match" }).click();
  await page
    .getByRole("toolbar", { name: "Selected receipts" })
    .getByRole("button", { name: "Delete" })
    .click();
  await page.getByRole("button", { name: "Delete 26 receipts" }).click();

  const stepUp = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(stepUp).toContainText("Set up two-step sign-in");
  await stepUp.getByRole("link", { name: "Open Security settings" }).click();
  await expect(page).toHaveURL(/\/app\/settings\/security/);
  await expect(stepUp).toBeHidden();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await page.goto("/app/receipts");
  await expect(page.getByText("26 receipts in this workspace")).toBeVisible();
});

test("on a phone, Select turns rows into checkboxes with actions over the tab bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = uniqueEmail("bulk-phone");
  await signUp(page, email);
  await seedReceipts(email, ["Bakery", "Bookshop", "Bike repair"]);
  await page.goto("/app/receipts");
  await waitForHydrated(page.getByRole("button", { name: "Select", exact: true }));
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select Bakery" }).check();
  await page.getByRole("checkbox", { name: "Select Bookshop" }).check();
  const bar = page.getByRole("toolbar", { name: "Selected receipts" });
  await expect(bar).toBeInViewport();
  // The bar replaces the tab bar, Scan's raised button included.
  const tabs = page.locator("[data-slot=tab-bar]");
  await expect(tabs).toBeHidden();
  await expect(tabs.locator('a[href*="/app/upload"]')).toBeHidden();
  // The last row clears the bar.
  const lastRow = page.getByRole("list", { name: "Receipts" }).getByRole("listitem").last();
  await lastRow.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const rowBox = (await lastRow.boundingBox())!;
  const barBox = (await bar.boundingBox())!;
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(barBox.y);
  await bar.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete 2 receipts?" })
    .getByRole("button", { name: "Delete 2 receipts" })
    .click();
  await expect(page.getByText("Deleted 2 receipts")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(bar).toBeHidden();
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Scan" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
