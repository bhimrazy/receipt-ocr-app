import { expect, test, type Page } from "@playwright/test";

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

const hrefs = (page: Page) =>
  mainNav(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));

test("every marketing page's header links the guides and use cases, and the home sections", async ({
  page,
}) => {
  await page.goto("/");
  expect(await hrefs(page)).toEqual(["#how", "/use-cases", "/guides", "#pricing", "#faq"]);

  for (const path of ["/pricing", "/guides", "/guides/receipt-ocr", "/use-cases/bookkeeping"]) {
    await page.goto(path);
    expect(await hrefs(page), path).toEqual([
      "/#how",
      "/use-cases",
      "/guides",
      "/pricing",
      "/#faq",
    ]);
  }
});

test("the header marks the section a page belongs to", async ({ page }) => {
  await page.goto("/guides");
  await expect(mainNav(page).getByRole("link", { name: "Guides" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto("/guides/receipt-ocr");
  await expect(mainNav(page).getByRole("link", { name: "Guides" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(mainNav(page).getByRole("link", { name: "Use cases" })).not.toHaveAttribute(
    "aria-current",
  );
});

test("the footer links each collection's hub, and the home page links the guides", async ({
  page,
}) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "All guides" })).toHaveAttribute("href", "/guides");
  await expect(footer.getByRole("link", { name: "All use cases" })).toHaveAttribute(
    "href",
    "/use-cases",
  );
  await page.locator("main").getByRole("link", { name: "Read the guides" }).click();
  await expect(page).toHaveURL(/\/guides$/);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the menu reaches the guides", async ({ page }) => {
    await page.goto("/use-cases/bookkeeping");
    await page.getByRole("button", { name: "Open menu" }).click();
    await mainNav(page).getByRole("link", { name: "Guides" }).click();
    await expect(page).toHaveURL(/\/guides$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
