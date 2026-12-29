import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { seedReceipts, signUp, uniqueEmail, waitForHydrated } from "./helpers";

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const LONG_NAME = "Riverside Stationery and Print";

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

  // Filter and sort are one sheet; what it sets stays on screen as a removable chip.
  const filter = page.getByRole("button", { name: /^Filter and sort/ });
  expect((await filter.boundingBox())!.height).toBeGreaterThanOrEqual(44);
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
  await expect(page.getByText("3 matching receipts")).toBeVisible();
  await chip.click();
  await expect(page).not.toHaveURL(/category=/);
  await expect(page).toHaveURL(/sort=merchant/);
  await expect(filter).toBeFocused();

  // Nothing matching says what was searched, and never "0 receipts in this workspace".
  await page.getByRole("searchbox", { name: "Search receipts" }).fill("zzz");
  await expect(page.getByText("No receipts match “zzz”")).toBeVisible();
  await expect(page.getByText(/0 receipts/)).toHaveCount(0);
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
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
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // The row itself still opens the receipt.
  await name.click();
  await expect(page).toHaveURL(/\/app\/receipts\/[0-9a-f-]{36}$/);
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

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole("toolbar", { name: "Selected receipts" })).toContainText(
    "1 receipt selected",
  );
  await expect(list(page).getByRole("link", { name: LONG_NAME })).toBeVisible();
});
