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
  expect(await hrefs(page)).toEqual(["#how", "/use-cases", "/guides", "/pricing", "#faq"]);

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

const siteHeader = (page: Page) => page.locator('[data-slot="site-header"]');

const scrollTo = (page: Page, top: number) =>
  page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);

for (const width of [1440, 390]) {
  test(`at ${width} the pill widens into a full-width bar, and its content stays in the page's column`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    const edge = siteHeader(page).locator(".site-header-edge");
    const brand = siteHeader(page).getByRole("link", { name: "ReceiptOCR home" });
    const left = (await brand.boundingBox())!.x;
    expect(left).toBe((await page.getByRole("heading", { level: 1 }).boundingBox())!.x);
    await expect(edge).toHaveCSS("clip-path", /28px/);

    await scrollTo(page, 300);
    await expect(siteHeader(page)).toHaveAttribute("data-docked");
    await expect(edge).toHaveCSS("clip-path", "inset(0px)");
    expect((await brand.boundingBox())!.x).toBe(left);

    // It leaves at 16px but returns only at 4px, so it doesn't flicker near the edge.
    await scrollTo(page, 10);
    await page.waitForTimeout(100);
    await expect(siteHeader(page)).toHaveAttribute("data-docked");
    await scrollTo(page, 0);
    await expect(siteHeader(page)).not.toHaveAttribute("data-docked");
    await expect(edge).toHaveCSS("clip-path", /28px/);
  });
}

test("a page that loads already scrolled shows the docked bar without animating it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const ran: string[] = [];
    Object.assign(window, { headerTransitions: ran });
    document.addEventListener("transitionrun", (event) => {
      const { className } = event.target as HTMLElement;
      if (String(className).includes("site-header-")) ran.push(event.propertyName);
    });
  });
  const ran = () =>
    page.evaluate(() => (window as unknown as { headerTransitions: string[] }).headerTransitions);

  // A reload comes back where it was. An #anchor wouldn't do: the page glides there from the top,
  // and the bar rightly animates on the way.
  await page.goto("/");
  await scrollTo(page, 2000);
  await page.reload();
  await expect(siteHeader(page)).toHaveAttribute("data-docked");
  await expect(siteHeader(page)).toHaveAttribute("data-animate");
  expect(await ran()).toEqual([]);

  // Retried: sections still being laid out above can move the page after one scroll.
  await expect
    .poll(async () => {
      await scrollTo(page, 0);
      return ran();
    })
    .toContain("clip-path");
});

test("a page opened at an #anchor ends there under the docked bar", async ({ page }) => {
  await page.goto("/#faq");
  await expect
    .poll(() => page.locator("#faq").evaluate((el) => Math.round(el.getBoundingClientRect().top)))
    .toBe(72);
  await expect(siteHeader(page)).toHaveAttribute("data-docked");
  await expect(siteHeader(page).locator(".site-header-edge")).toHaveCSS("clip-path", "inset(0px)");
});

test("the open menu hangs from a bar that is in place at once, and a wheel over the page closes it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pricing");
  await expect(siteHeader(page)).toHaveAttribute("data-animate");
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.locator("#site-menu");
  await expect(menu).toBeVisible();
  await expect(page.locator(".site-header-dock")).toHaveCSS("transition-duration", "0s");
  await page.mouse.move(195, 700);
  await page.mouse.wheel(0, 200);
  await expect(menu).toBeHidden();
});

test("the first Tab on the pricing page reaches the skip link", async ({ page }) => {
  await page.goto("/pricing");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
});

test("section links land just under the header, from the page and from another one", async ({
  page,
}) => {
  const top = (id: string) =>
    page.locator(`#${id}`).evaluate((section) => section.getBoundingClientRect().top);
  const landed = (id: string) =>
    expect
      .poll(async () => Math.abs((await top(id)) - 72), { message: id, timeout: 5_000 })
      .toBeLessThan(2);

  await page.goto("/");
  for (const [name, id] of [
    ["How it works", "how"],
    ["FAQ", "faq"],
  ] as const) {
    await mainNav(page).getByRole("link", { name }).click();
    await landed(id);
  }
  await page.goto("/guides");
  await mainNav(page).getByRole("link", { name: "FAQ" }).click();
  await expect(page).toHaveURL(/\/#faq$/);
  await landed("faq");
});

test.describe("with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("the header switches without a transition", async ({ page }) => {
    await page.goto("/");
    for (const selector of [".site-header-dock", ".site-header-edge", ".site-header-fill"]) {
      await expect(page.locator(selector)).toHaveCSS("transition-duration", "0s");
    }
    await scrollTo(page, 300);
    await expect(siteHeader(page)).toHaveAttribute("data-docked");
  });

  test("going back up the page by keyboard never leaves focus under the header", async ({
    page,
  }) => {
    await page.goto("/");
    const footerLink = page.getByRole("contentinfo").getByRole("link").first();
    await footerLink.focus();
    const hidden: string[] = [];
    let seen = 0;
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Shift+Tab");
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el?.closest("main")) return null;
        return { text: el.textContent || el.id, top: el.getBoundingClientRect().top };
      });
      if (!focused) break;
      seen++;
      if (focused.top < 56) hidden.push(`${focused.text} at ${focused.top}`);
    }
    expect(seen).toBeGreaterThan(5);
    expect(hidden).toEqual([]);
  });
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

  test("tabbing past the last menu row closes the menu and moves on", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    await mainNav(page).getByRole("link", { name: "FAQ" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("#site-menu")).toHaveCount(0);
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("main")))).toBe(true);
  });

  test("at 400% zoom the menu scrolls to its last link", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 256 });
    await page.goto("/guides");
    await page.getByRole("button", { name: "Open menu" }).click();
    const faq = mainNav(page).getByRole("link", { name: "FAQ" });
    await expect(faq).not.toBeInViewport();
    await faq.click();
    await expect(page).toHaveURL(/\/#faq$/);
  });

  test("on its side the header scrolls away, unless its menu is open", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await scrollTo(page, 400);
    await expect(siteHeader(page)).not.toBeInViewport();

    await scrollTo(page, 0);
    await page.getByRole("button", { name: "Open menu" }).click();
    await scrollTo(page, 400);
    await expect(page.locator("#site-menu")).toBeInViewport({ ratio: 1 });
  });
});

// Temporary: how often the bar animates, opened at an anchor (as the test was) and reloaded part-way down (as it is).
for (const how of ["anchor", "reload"] as const) {
  for (let i = 1; i <= 30; i++) {
    test(`TEMP ${how} ${i}`, async ({ page }) => {
      await page.addInitScript(() => {
        const ran: string[] = [];
        Object.assign(window, { ran });
        document.addEventListener("transitionrun", (event) => {
          if (String((event.target as HTMLElement).className).includes("site-header-"))
            ran.push(`${event.propertyName} at y=${Math.round(window.scrollY)}`);
        });
        document.addEventListener("DOMContentLoaded", () => {
          const header = document.querySelector('[data-slot="site-header"]')!;
          new MutationObserver((all) => {
            for (const m of all) ran.push(`#${m.attributeName} at y=${Math.round(window.scrollY)}`);
          }).observe(header, {
            attributes: true,
            attributeFilter: ["data-docked", "data-animate"],
          });
        });
      });
      if (how === "anchor") await page.goto("/#faq");
      else {
        await page.goto("/");
        await scrollTo(page, 2000);
        await page.reload();
      }
      await expect(siteHeader(page)).toHaveAttribute("data-docked");
      await expect(siteHeader(page)).toHaveAttribute("data-animate");
      await page.waitForTimeout(300);
      const ran = await page.evaluate(() => (window as unknown as { ran: string[] }).ran);
      const moved = ran.filter((r) => !r.startsWith("#")).length;
      console.log(`TEMP-RESULT ${how} ${moved ? "animated" : "still"} ${JSON.stringify(ran)}`);
    });
  }
}
