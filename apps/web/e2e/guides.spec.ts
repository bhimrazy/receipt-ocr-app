import { expect, test } from "@playwright/test";

const GUIDE = "/guides/receipt-ocr";

test("the guide's first tab stop skips past the header to the article", async ({ page }) => {
  await page.goto(GUIDE);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
});

test("the guide's outbound links are nofollow and its internal links are followed", async ({
  page,
}) => {
  await page.goto(GUIDE);
  const links = await page.locator("main a[href]").evaluateAll((anchors) =>
    anchors.map((a) => ({
      href: a.getAttribute("href") ?? "",
      rel: a.getAttribute("rel") ?? "",
    })),
  );
  const outbound = links.filter((link) => /^https?:/.test(link.href));
  expect(outbound.length).toBeGreaterThan(0);
  expect(outbound.filter((link) => !link.rel.split(" ").includes("nofollow"))).toEqual([]);
  const internal = links.filter((link) => /^[/#]/.test(link.href));
  expect(internal.filter((link) => link.rel.includes("nofollow"))).toEqual([]);
});

test("every figure has a caption and a text alternative", async ({ page }) => {
  await page.goto(GUIDE);
  const figures = page.locator("figure[data-figure]");
  await expect(figures).toHaveCount(6);
  for (const figure of await figures.all()) {
    await expect(figure.locator("figcaption")).not.toBeEmpty();
    await expect(figure.getByRole("img").first()).toHaveAccessibleName(/\d/);
  }
});

test("the rail marks the section being read, and nothing above the first one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(GUIDE);
  const rail = page.getByRole("navigation", { name: "On this page" });
  const current = rail.locator('[aria-current="location"]');
  await rail.getByRole("link", { name: "Costs" }).click();
  await expect(current).toHaveText("Costs");
  // A jump passes the short last sections without stopping in them.
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
  );
  await expect(current).toHaveText("How we wrote this");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(current).toHaveCount(0);
});

test("a figure's table opens in place", async ({ page }) => {
  await page.goto(GUIDE);
  const table = page.getByRole("table", { name: /^receipt-bench results/ });
  await expect(table).toBeHidden();
  await page.getByText("See the table, with cost per receipt").click();
  await expect(table).toBeVisible();
});

test("the hub's card opens the guide, and its section links open their sections", async ({
  page,
}) => {
  await page.goto("/guides");
  const card = page.getByRole("article");
  await expect(card).toHaveCount(1);
  await card.getByRole("link", { name: "Costs", exact: true }).click();
  await expect(page).toHaveURL(/\/guides\/receipt-ocr#costs$/);
  await page.goto("/guides");
  await card.getByRole("link", { name: "What is receipt OCR?" }).click();
  await expect(page).toHaveURL(/\/guides\/receipt-ocr$/);
  await page.goto("/guides");
  // The title link covers the picture, so the click must go to the point, not to the image.
  await card.locator("img").scrollIntoViewIfNeeded();
  const picture = (await card.locator("img").boundingBox())!;
  await page.mouse.click(picture.x + picture.width / 2, picture.y + picture.height / 2);
  await expect(page).toHaveURL(/\/guides\/receipt-ocr$/);
});

test.describe("a guide on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the support button stays off the article and returns below it", async ({ page }) => {
    await page.goto(GUIDE);
    const launcher = page.locator('[data-slot="support-launcher"]');
    await page
      .getByRole("heading", { name: "How accurate is receipt OCR?" })
      .scrollIntoViewIfNeeded();
    await expect(launcher).toHaveAttribute("inert", "");
    await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(launcher).not.toHaveAttribute("inert");
  });

  test("only code blocks are wider than the screen, and On this page opens in place", async ({
    page,
  }) => {
    await page.goto(GUIDE);
    // The page shell clips overflow, so look for any element that runs off screen unclipped.
    const wide = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      const clipped = (el: Element) => {
        for (let a = el.parentElement; a && a !== main; a = a.parentElement) {
          if (getComputedStyle(a).overflowX !== "visible") return true;
        }
        return false;
      };
      return [...main.querySelectorAll("*")]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !clipped(el))
        .map((el) => el.outerHTML.slice(0, 80));
    });
    expect(wide).toEqual([]);

    // Figure frames clip too, so nothing drawn may cross a frame's edge (its grid backdrop aside).
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll("figure[data-figure] > div:first-child")].flatMap((frame) => {
        const edge = frame.getBoundingClientRect();
        return [...frame.querySelectorAll("*:not(.receipt-grid)")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > edge.right + 0.5 || r.left < edge.left - 0.5);
          })
          .map((el) => el.outerHTML.slice(0, 80));
      }),
    );
    expect(cut).toEqual([]);

    // Measured when it opens, so a keyboard can scroll the long lines.
    await page.getByText("See all the fields as JSON").click();
    await expect(page.getByRole("region", { name: "extraction.json" })).toHaveAttribute(
      "tabindex",
      "0",
    );

    const toc = page.locator("details").filter({ hasText: "On this page" });
    await toc.locator("summary").click();
    const nav = toc.getByRole("navigation", { name: "On this page" });
    await expect(nav.getByRole("link")).toHaveCount(12);
    await nav.getByRole("link", { name: "Costs" }).click();
    await expect(page).toHaveURL(/#costs$/);
    await expect(
      page.getByRole("heading", { name: "How much does receipt OCR cost?" }),
    ).toBeInViewport();
  });
});
