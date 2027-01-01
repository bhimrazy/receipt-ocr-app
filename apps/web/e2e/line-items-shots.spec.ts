import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { openPage, signUp, uniqueEmail, uploadFromReview } from "./helpers";

test.describe.configure({ retries: 0 });
test.skip(process.env.E2E_UPLOAD !== "1", "needs the fixture reader");

test("temporary: screenshots of the line item editor", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const email = uniqueEmail("shots");
  await signUp(page, email);
  await openPage(page, "/app");
  await page
    .locator('[data-ready] input[type="file"][multiple]')
    .first()
    .setInputFiles(path.join(import.meta.dirname, "../../../packages/bench/fixtures/npr-lakh.png"));
  await uploadFromReview(page);
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
  const url = page.url();
  const id = url.split("/").pop()!;
  await expect(page.getByRole("button", { name: "Edit details" })).toBeVisible({ timeout: 30_000 });
  const reset = async (blankName = false) => {
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
    await sql`update receipts set merchant = 'Himalayan Electronics Pvt. Ltd.', receipt_date = '2026-09-14', category = 'Office supplies', currency = 'NPR', subtotal = 140850, tax = 18310.50, tip = null, discount = null, service_charge = null, total = 159160.50, review_reasons = '{}', reviewed_at = null, updated_at = now() where id = ${id}`;
    await sql`delete from receipt_items where receipt_id = ${id}`;
    await sql`insert into receipt_items (receipt_id, name, quantity, unit_price, total_price, position) values
      (${id}, 'Wireless Router AX3000', 2, 8750, 17500, 0), (${id}, 'UPS 650VA', 1, 12400, 12400, 1),
      (${id}, 'Cat6 Cable 50m', 3, 4150, 12540, 2), (${id}, ${blankName ? "" : "Laptop Stand"}, 1, 98500, 98500, 3)`;
    await sql.end();
  };
  const storageState = await page.context().storageState();
  for (const [width, theme] of [
    [390, "light"],
    [390, "dark"],
    [1440, "light"],
    [1440, "dark"],
  ] as const) {
    const phone = width === 390;
    const context = await browser.newContext({
      storageState,
      viewport: { width, height: phone ? 844 : 900 },
      deviceScaleFactor: phone ? 2 : 1,
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: "reduce",
      colorScheme: theme,
    });
    await context.addInitScript((value) => localStorage.setItem("theme", value), theme);
    const view: Page = await context.newPage();
    const shot = (name: string, fullPage = false) =>
      view.screenshot({ path: test.info().outputPath(`${name}-${width}-${theme}.png`), fullPage });
    const line = async (n: number) => {
      const row = view.getByRole("button", { name: new RegExp(`^Line ${n}: `) });
      await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await row.click();
    };
    const save = view.getByRole("button", { name: "Save changes" });
    await reset();
    await openPage(view, url);
    await shot("read", true);
    await view.getByRole("button", { name: "Edit line items" }).click();
    await line(3);
    await view.waitForTimeout(300);
    await shot("open");
    await view.getByRole("button", { name: "Use Rs 12,450.00" }).click();
    await line(2);
    await view.getByRole("button", { name: "Remove", exact: true }).click();
    await view.getByRole("button", { name: "Add line" }).click();
    await view.getByRole("textbox", { name: "Item", exact: true }).fill("UPS 650VA battery");
    await view.getByLabel("Unit price", { exact: true }).fill("12400");
    await view.waitForTimeout(300);
    await shot("added");
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
    await sql`update receipts set updated_at = now() where id = ${id}`;
    await sql.end();
    await save.click();
    await expect(view.getByRole("button", { name: "Load the latest" })).toBeVisible();
    await shot("changed");
    await reset(true);
    await openPage(view, url);
    await view.getByRole("button", { name: "Edit line items" }).click();
    await line(3);
    await view.getByLabel("Amount", { exact: true }).fill("12450");
    await save.click();
    await expect(view.getByText("Add a name, or remove this line.")).toBeVisible();
    await view.waitForTimeout(300);
    await shot("unnamed");
    await context.close();
  }
  expect("screenshots", "fails on purpose, so CI keeps the files").toBe("kept");
});
