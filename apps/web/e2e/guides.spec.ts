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
  await expect(figures).toHaveCount(7);
  for (const figure of await figures.all()) {
    await expect(figure.locator("figcaption")).not.toBeEmpty();
    await expect(figure.getByRole("img").first()).toHaveAccessibleName(/\d/);
  }
});

test.describe("a guide on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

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

    const toc = page.locator("details").filter({ hasText: "On this page" });
    await toc.locator("summary").click();
    const nav = toc.getByRole("navigation", { name: "On this page" });
    await expect(nav.getByRole("link")).toHaveCount(12);
    await nav.getByRole("link", { name: "Costs" }).click();
    await expect(page).toHaveURL(/#costs$/);
    await expect(
      page.getByRole("heading", { name: "What receipt OCR costs for 1,000 receipts" }),
    ).toBeInViewport();
  });
});
