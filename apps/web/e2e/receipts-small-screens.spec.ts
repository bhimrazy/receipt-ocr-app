import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import postgres from "postgres";
import { seedReceipts, signUp, uniqueEmail, waitForHydrated } from "./helpers";

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const LONG_NAME = "Riverside Stationery and Print";
/** 44 px, less a hair: on a fractional offset such a control can measure 43.9999. */
const TOUCH_TARGET = 43.99;

// One account for the file: sign-up is rate-limited per client.
test.describe.configure({ mode: "serial" });
const email = uniqueEmail("small");
let session: BrowserContextOptions["storageState"];

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    extraHTTPHeaders: testInfo.project.use.extraHTTPHeaders,
  });
  const page = await context.newPage();
  await signUp(page, email);
  session = await context.storageState();
  await context.close();
});

test.use({ storageState: async ({}, provide) => provide(session) });

const list = (page: Page) => page.getByRole("list", { name: "Receipts" });

test("an empty account gets the title and one way in, no toolbar", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/app/receipts");
  await expect(page.getByText("No receipts yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Upload a receipt" })).toBeInViewport();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
  await expect(page.getByText("in this workspace")).toHaveCount(0);
});

test("on a phone, receipts show on the first screen and every control is within reach", async ({
  page,
}) => {
  await seedReceipts(email, [LONG_NAME, "Sunrise Bakery", "Harbor Parking"]);
  await page.setViewportSize(PHONE);
  await page.goto("/app/receipts");

  const tabs = (await page.locator("[data-slot=tab-bar]").boundingBox())!;
  const second = (await list(page).getByRole("listitem").nth(1).boundingBox())!;
  expect(second.y + second.height).toBeLessThanOrEqual(tabs.y);

  // Export moved into the app bar's menu.
  const more = page.getByRole("button", { name: "More actions" });
  await waitForHydrated(more);
  await more.click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);

  // Filter and sort are one sheet; what it sets stays on screen, as a chip or in the count line.
  const filter = page.getByRole("button", { name: /^Filter and sort/ });
  expect((await filter.boundingBox())!.height).toBeGreaterThan(TOUCH_TARGET);
  await filter.click();
  const sheet = page.getByRole("dialog", { name: "Filter and sort" });
  await sheet.getByLabel("Sort").click();
  await page.getByRole("option", { name: "Merchant, A to Z" }).click();
  await expect(page).toHaveURL(/sort=merchant/);
  await sheet.getByLabel("Category").click();
  await page.getByRole("option", { name: "Groceries" }).click();
  await expect(page).toHaveURL(/category=Groceries/);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(filter).toBeFocused();

  const chip = page.getByRole("button", { name: "Remove filter: Groceries" });
  await expect(chip).toBeInViewport();
  await expect(page.getByRole("status").filter({ hasText: "3 matching" })).toContainText(
    "3 matching receipts, merchant A to Z",
  );
  await chip.click();
  await expect(page).not.toHaveURL(/category=/);
  await expect(page).toHaveURL(/sort=merchant/);
  await expect(filter).toBeFocused();

  // Nothing matching says what was searched, and never "0 receipts in this workspace".
  await page.getByRole("searchbox", { name: "Search receipts" }).fill("zzz");
  await expect(page.getByText("No receipts match “zzz”")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "No matching receipts" })).toBeVisible();
  await expect(page.getByText(/\b0 receipts/)).toHaveCount(0);
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(3);
  await expect(page).toHaveURL(/sort=merchant/);
  await expect(filter).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("two chips removed before the first change lands both stay removed", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/app/receipts?category=Groceries&from=2026-01-01&sort=merchant&dir=asc");
  const first = page.getByRole("button", { name: "Remove filter: Groceries" });
  const second = page.getByRole("button", { name: /^Remove filter: From/ });
  await waitForHydrated(first);
  await page.route("**/app/receipts**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    // A later change cancels the earlier request.
    await route.continue().catch(() => {});
  });
  await first.click();
  await second.click();
  await expect(page).toHaveURL(/\/app\/receipts\?sort=merchant&dir=asc$/);
  await expect(page.getByRole("list", { name: "Active filters" })).toHaveCount(0);
});

test("Clear keeps the sort and page size, and focus stays with the filters", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/app/receipts?category=Groceries&sort=merchant&dir=asc&size=50");
  const filter = page.getByRole("button", { name: /^Filter and sort/ });
  const clear = page.getByRole("link", { name: "Clear filters" });
  await waitForHydrated(clear);
  await clear.click();
  await expect(page).toHaveURL(/\/app\/receipts\?sort=merchant&dir=asc&size=50$/);
  await expect(filter).toBeFocused();

  await page.goto("/app/receipts?category=Groceries");
  await waitForHydrated(filter);
  await filter.click();
  const sheet = page.getByRole("dialog", { name: "Filter and sort" });
  await sheet.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(sheet.getByRole("button", { name: "Done" })).toBeFocused();
});

test("on a tablet, merchant names are whole and rows can still be selected", async ({ page }) => {
  await page.setViewportSize(TABLET);
  await page.goto("/app/receipts");
  await expect(page.getByRole("table")).toBeHidden();
  const name = list(page).getByRole("link", { name: LONG_NAME });
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.getByRole("link", { name: "Export CSV" })).toBeVisible();

  const box = list(page).getByRole("checkbox", { name: `Select ${LONG_NAME}` });
  await waitForHydrated(box);
  await box.check();
  const bar = page.getByRole("toolbar", { name: "Selected receipts" });
  await expect(bar).toContainText("1 receipt selected");
  for (const button of await bar.getByRole("button").all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThan(TOUCH_TARGET);
  }
  // Every control in the sheet is a full touch target here too.
  const filter = page.getByRole("button", { name: /^Filter and sort/ });
  await filter.click();
  const sheet = page.getByRole("dialog", { name: "Filter and sort" });
  for (const control of await sheet.locator("a, button:visible, input:visible").all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThan(TOUCH_TARGET);
  }
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();

  // The row itself still opens the receipt.
  await name.click();
  await expect(page).toHaveURL(/\/app\/receipts\/[0-9a-f-]{36}$/);
});

test("a small desktop keeps Try again on a failed receipt", async ({ page }) => {
  const [id] = await seedReceipts(email, ["Unreadable"]);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  await sql`update receipts set status = 'failed' where id = ${id!}`;
  await sql.end();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/app/receipts?status=failed");
  await expect(page.getByRole("table").getByRole("button", { name: "Try again" })).toBeVisible();
});

test("turning a phone sideways while selecting keeps the selection", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/app/receipts");
  const select = page.getByRole("button", { name: "Select", exact: true });
  await waitForHydrated(select);
  await select.click();
  await list(page)
    .getByRole("checkbox", { name: `Select ${LONG_NAME}` })
    .check();

  await expect(page.getByRole("button", { name: "More actions" })).toBeHidden();

  await page.setViewportSize({ width: 844, height: 390 });
  const bar = page.getByRole("toolbar", { name: "Selected receipts" });
  await expect(bar).toContainText("1 receipt selected");
  await expect(list(page).getByRole("link", { name: LONG_NAME })).toBeVisible();

  // Back upright: still selecting, with the ticks and actions on screen.
  await page.setViewportSize(PHONE);
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Delete" })).toBeInViewport();
  await expect(list(page).getByRole("checkbox", { name: `Select ${LONG_NAME}` })).toBeChecked();
  await expect(list(page).getByRole("checkbox", { checked: true })).toHaveCount(1);
});
