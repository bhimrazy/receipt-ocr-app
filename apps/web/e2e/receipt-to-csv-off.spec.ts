import { expect, test } from "@playwright/test";

// A build without RECEIPT_TO_CSV_PAGE, as production is until launch: CI runs this in the
// Turnstile job, whose build doesn't set the flag.
test.skip(process.env.E2E_RECEIPT_TO_CSV_OFF !== "1", "E2E_RECEIPT_TO_CSV_OFF=1 only");

const PROD_HOST = "receipt-ocr.bhimraj.com.np";

test("with the flag off the page is a 404 and nothing links to it", async ({ page, request }) => {
  const res = await page.goto("/receipt-to-csv");
  expect(res?.status()).toBe(404);

  await page.goto("/");
  await expect(page.getByRole("link", { name: "See how it works" })).toBeVisible();
  await expect(page.locator('a[href="/receipt-to-csv"]')).toHaveCount(0);
  expect(await page.content()).not.toContain("without an account");

  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).not.toContain("receipt-to-csv");
  for (const file of ["/llms.txt", "/llms-full.txt"]) {
    const llms = await request.get(file, { headers: { host: PROD_HOST } });
    expect(llms.status(), file).toBe(200);
    expect(await llms.text(), file).not.toMatch(/receipt-to-csv|Receipt to CSV/);
  }
});
