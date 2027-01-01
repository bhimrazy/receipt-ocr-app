import { expect, test } from "@playwright/test";
import { signUpWithForm, uniqueEmail } from "./helpers";

const header = (page: import("@playwright/test").Page) => page.locator("header");

test("the landing header offers the app to signed-in visitors and sign-in to others", async ({
  page,
}) => {
  await page.goto("/");
  await expect(header(page).getByRole("link", { name: "Start free" })).toBeVisible();
  await expect(header(page).getByRole("link", { name: "Open the app" })).toHaveCount(0);

  await signUpWithForm(page, uniqueEmail("landing"));
  await page.goto("/");
  await expect(header(page).getByRole("link", { name: /Open the app/ })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the header shows Sign in and Start free without opening the menu", async ({ page }) => {
    await page.goto("/");
    const signIn = header(page).getByRole("link", { name: "Sign in", exact: true });
    await expect(signIn).toBeVisible();
    await expect(header(page).getByRole("link", { name: "Start free" })).toBeVisible();
    const signInBox = (await signIn.boundingBox())!;
    expect(signInBox.height).toBeGreaterThanOrEqual(44);
    expect(signInBox.width).toBeGreaterThanOrEqual(44);
    // The header is fixed, so an overflow wouldn't scroll the page: check the last control instead.
    const row = (await header(page).locator('[data-slot="site-header-row"]').boundingBox())!;
    const menu = (await page.getByRole("button", { name: "Open menu" }).boundingBox())!;
    // The icon lines up with the row's edge, so its 44px target reaches 12px past it.
    expect(menu.x + menu.width).toBeLessThanOrEqual(row.x + row.width + 12);

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.locator("#site-menu").getByRole("link", { name: "Sign in" })).toHaveCount(0);
    await page.getByRole("button", { name: "Close menu" }).click();

    await signIn.click();
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test("the chat launcher stays off the hero's example and returns past it", async ({ page }) => {
    await page.goto("/");
    const launcher = page.locator('button[aria-label="Help and feedback"]');
    // The wrapper fades; the button itself keeps opacity 1.
    const corner = launcher.locator("..");
    await expect(launcher).toHaveAttribute("inert");
    await expect(corner).toHaveCSS("opacity", "0");

    await page.locator("#how").scrollIntoViewIfNeeded();
    await expect(launcher).not.toHaveAttribute("inert");
    await expect(corner).toHaveCSS("opacity", "1");
    await launcher.click();
    await expect(page.getByRole("dialog")).toBeVisible();

    // An open panel stays put when the hero comes back into view.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator('button[aria-label="Close help and feedback"]')).not.toHaveAttribute(
      "inert",
    );
  });

  for (const width of [375, 390, 430]) {
    test(`at ${width} px the hero fits, with full-width buttons and the example below`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const start = page.locator("main").getByRole("link", { name: "Start free" }).first();
      const box = (await start.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(width - 2 * 20 - 1);
      expect(box.height).toBeGreaterThanOrEqual(44);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });
  }
});

test("the hero names the job and reads its example as one caption, with invented merchants", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Receipts in. Spreadsheet out.");
  await expect(
    page.locator("main").getByRole("link", { name: "Start free" }).first(),
  ).toHaveAttribute("href", "/sign-up");
  const example = page.getByRole("figure", { name: /Example: a receipt photo/ });
  await expect(example).toBeVisible();
  // The example's fields are not announced or focusable as if they were the visitor's data.
  await expect(example.locator("> [aria-hidden=true]")).toHaveCount(1);
  await expect(example.locator("a, button, [tabindex]")).toHaveCount(0);
  await expect(page.getByText("Blue Door Bistro", { exact: true }).first()).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/Whole Foods|Starbucks|Shell/);

  const checked = page.getByRole("region", { name: /second look/ });
  await expect(
    checked.getByText(/The amounts add up to \$23\.60, but the total says \$26\.30/),
  ).toBeVisible();
  await expect(checked.getByRole("link", { name: "Source on GitHub" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\//,
  );
  await expect(checked).not.toContainText(/open source/i);
});

test("on a short window the help panel opens over the header, and Close works", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Help and feedback" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
  // The click fails if the header is on top of the button.
  await dialog.getByRole("button", { name: "Close" }).click({ timeout: 5_000 });
  await expect(dialog).toBeHidden();

  // The cookie card lifts the panel by its height; the panel gets shorter to stay on screen.
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--site-bottom-inset", "160px"),
  );
  await page.getByRole("button", { name: "Help and feedback" }).click();
  await expect(dialog.getByText("Help and feedback")).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Close" }).click({ timeout: 5_000 });
  await expect(dialog).toBeHidden();
});

test("on a wide screen the chat launcher shows beside the hero", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Help and feedback" });
  await expect(launcher).toBeVisible();
  await expect(launcher).not.toHaveAttribute("inert");
  await expect(launcher.locator("..")).toHaveCSS("opacity", "1");
});

test("the first Tab offers a skip link that moves focus past the header", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
});

test("the header's section links come in the order of the sections on the page", async ({
  page,
}) => {
  await page.goto("/");
  const hrefs = await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link")
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")!).filter((href) => href.startsWith("#")),
    );
  expect(hrefs).toEqual(["#how", "#faq"]);
  const tops = await page.evaluate(
    (ids) => ids.map((id) => document.querySelector(id)!.getBoundingClientRect().top),
    hrefs,
  );
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
});

test("a stale hint without a session lands on sign-in and is cleared", async ({
  context,
  page,
  baseURL,
}) => {
  await context.addCookies([{ name: "signed_in_hint", value: "1", url: baseURL! }]);
  await page.goto("/");
  await header(page)
    .getByRole("link", { name: /Open the app/ })
    .click();
  await expect(page).toHaveURL(/\/sign-in/);
  expect((await context.cookies()).find((c) => c.name === "signed_in_hint")).toBeUndefined();
});

test("the support form starts from a signed-in visitor's name and email, both editable", async ({
  page,
}) => {
  const email = uniqueEmail("support-prefill");
  await signUpWithForm(page, email);
  await page.goto("/");
  await page.getByRole("button", { name: "Help and feedback" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("E2E User");
  await expect(dialog.getByLabel("Email", { exact: true })).toHaveValue(email);
  await expect(dialog.getByLabel("Message")).toBeFocused();
  await dialog.getByLabel("Name", { exact: true }).fill("Someone Else");
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Someone Else");
});

test("a failed support panel chunk shows a fallback with retry instead of breaking the page", async ({
  page,
}) => {
  await page.goto("/privacy");
  // Everything the page needs is loaded; only the lazy panel chunk is fetched after this.
  let failing = true;
  await page.route(/\/_next\/static\/.*\.js/, (route) =>
    failing ? route.abort() : route.continue(),
  );
  await page.getByRole("button", { name: "Help and feedback" }).click();
  await expect(page.getByText("Couldn't load the form")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel(/email/i).first()).toBeVisible();
});

test("the landing pricing shows three plans and Custom opens the support form", async ({
  page,
}) => {
  await page.goto("/#pricing");
  const pricing = page.locator("#pricing");
  for (const name of ["Free", "Pro", "Custom"]) {
    await expect(pricing.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await expect(pricing.getByText("1 workspace", { exact: true })).toHaveCount(0);
  // Free signs up; Pro, the featured card, carries the one filled button and leads to /pricing.
  await expect(pricing.getByRole("link", { name: "Start free" })).toHaveAttribute(
    "href",
    "/sign-up",
  );
  await expect(pricing.getByRole("link", { name: /See pricing/ })).toHaveAttribute(
    "href",
    "/pricing",
  );
  await pricing.getByRole("button", { name: "Contact us" }).click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Plans & limits" }),
  ).toHaveAttribute("aria-pressed", "true");
});
