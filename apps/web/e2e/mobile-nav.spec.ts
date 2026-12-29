import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { seedReceipts, signUp, uniqueEmail } from "./helpers";

// Phone shell: tab bar, app bar with Back, account and receipt-action sheets.
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test.use(phone);

// One account for the file: sign-up is rate-limited per client.
test.describe.configure({ mode: "serial" });
const email = uniqueEmail("mobile");
let session: BrowserContextOptions["storageState"];
let receiptId = "";

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    ...phone,
    baseURL: testInfo.project.use.baseURL,
    extraHTTPHeaders: testInfo.project.use.extraHTTPHeaders,
  });
  const page = await context.newPage();
  await signUp(page, email);
  [receiptId = ""] = await seedReceipts(email, ["Phone Market"]);
  session = await context.storageState();
  await context.close();
});

test.use({ storageState: async ({}, provide) => provide(session) });

const tabBar = (page: Page) => page.getByRole("navigation", { name: "Main" });

async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
}

test("tab bar moves between sections and marks the active one", async ({ page }) => {
  await page.goto("/app");
  const tabs = tabBar(page);
  await expect(tabs).toBeVisible();
  // The desktop sidebar's account menu is not shown on a phone.
  await expect(page.getByRole("button", { name: "Account menu" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Add receipts" })).toBeHidden();

  await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "Scan" })).toHaveAttribute(
    "href",
    "/app/upload?capture=1",
  );

  await tabs.getByRole("link", { name: "Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(tabs.getByRole("link", { name: "Receipts" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(tabs.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  await expectNoSideScroll(page);

  await tabs.getByRole("link", { name: "Spending" }).click();
  await expect(page).toHaveURL(/\/app\/spending$/);
  await expect(tabs.getByRole("link", { name: "Spending" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(tabs.getByRole("link", { name: "Receipts" })).not.toHaveAttribute("aria-current");
  await expectNoSideScroll(page);

  await tabs.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(tabs.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expectNoSideScroll(page);

  await expect(tabs.getByRole("link")).toHaveText([
    "Home",
    "Receipts",
    "Scan",
    "Spending",
    "Settings",
  ]);
  // Every tab is at least 44px tall.
  for (const name of ["Home", "Receipts", "Scan", "Spending", "Settings"]) {
    const box = await tabs.getByRole("link", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test("Back returns from a receipt to Receipts", async ({ page }) => {
  const id = receiptId;
  await page.goto("/app/receipts");
  await page.getByRole("link", { name: "Phone Market" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/receipts/${id}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
  // A receipt belongs to Receipts in the tab bar.
  await expect(tabBar(page).getByRole("link", { name: "Receipts" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expectNoSideScroll(page);

  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);

  // Opened directly (no list behind it), Back still lands on Receipts.
  await page.goto(`/app/receipts/${id}`);
  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test("Back is named for the page you came from", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("link", { name: "Phone Market" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/app/receipts/${receiptId}$`));
  await page.getByRole("link", { name: "Back to Home" }).click();
  await expect(page).toHaveURL(/\/app$/);
});

test("account sheet opens, and closes with Escape or a tap outside", async ({ page }) => {
  await page.goto("/app");
  const trigger = page.getByRole("button", { name: "Account and workspace" });
  const sheet = page.getByRole("dialog", { name: "E2E User" });

  await trigger.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("group", { name: "Workspace" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Cookie settings" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(sheet).toBeVisible();
  // The backdrop above the sheet.
  await page.mouse.click(195, 60);
  await expect(sheet).toBeHidden();
});

test("Groups sits under Receipts, reached from Settings", async ({ page }) => {
  await page.goto("/app/settings");
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Groups" })
    .click();
  await expect(page).toHaveURL(/\/app\/receipts\/groups$/);
  await expect(tabBar(page).getByRole("link", { name: "Groups" })).toHaveCount(0);
  await expect(tabBar(page).getByRole("link", { name: "Receipts" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("link", { name: "Back to Settings" })).toBeVisible();

  await page.goto("/app/receipts/groups");
  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test("the old History and Groups URLs are gone", async ({ page }) => {
  for (const path of ["history", "groups"].map((old) => `/app/${old}`)) {
    expect((await page.goto(path))?.status(), path).toBe(404);
  }
});

test("receipt actions sheet offers edit, export and delete", async ({ page }) => {
  await page.goto(`/app/receipts/${receiptId}`);
  await page.getByRole("button", { name: "Receipt actions" }).click();
  const sheet = page.getByRole("dialog", { name: "Phone Market" });
  await expect(sheet).toBeVisible();
  for (const name of ["Edit details", "Export CSV", "Delete receipt"]) {
    const row = sheet.getByRole("button", { name });
    await expect(row).toBeVisible();
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.getByRole("button", { name: "Receipt actions" }).click();
  await sheet.getByRole("button", { name: "Edit details" }).click();
  await expect(sheet).toBeHidden();
  const merchant = page.getByLabel("Merchant", { exact: true });
  await expect(merchant).toBeFocused();
  // The form's heading too, clear of the sticky app bar.
  await expect(page.getByText("Correct the details")).toBeInViewport({ ratio: 1 });
  await expect(merchant).toBeInViewport({ ratio: 1 });
});

test("Delete moves focus from the sheet to the confirm dialog", async ({ page }) => {
  await page.goto(`/app/receipts/${receiptId}`);
  await page.getByRole("button", { name: "Receipt actions" }).click();
  await page
    .getByRole("dialog", { name: "Phone Market" })
    .getByRole("button", { name: "Delete receipt" })
    .click();
  await expect(page.getByRole("button", { name: "Keep receipt" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Receipt actions" })).toBeFocused();
});

test("a pressed button changes colour; chrome is unselectable, receipt data is not", async ({
  page,
}) => {
  await page.goto("/app/settings");
  const seePlans = page.getByRole("link", { name: /^Plan and billing/ });
  const bg = () => seePlans.evaluate((el) => getComputedStyle(el).backgroundColor);
  const resting = await bg();
  const box = (await seePlans.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(bg).not.toBe(resting);
  await page.mouse.up();

  const userSelect = (loc: ReturnType<Page["locator"]>) =>
    loc.evaluate((el) => getComputedStyle(el).userSelect);
  expect(await userSelect(tabBar(page).getByRole("link").first())).toBe("none");

  await page.goto("/app/receipts");
  const row = page.getByRole("list").getByRole("listitem").filter({ hasText: "Phone Market" });
  await expect(row).toBeVisible();
  expect(await userSelect(row.locator("span.font-mono"))).not.toBe("none");
});

test("Settings is a grouped list of rows that open their page or a sheet", async ({ page }) => {
  await page.goto("/app/settings");
  const list = page.getByRole("navigation", { name: "Settings" });
  await expect(
    list.getByRole("link", { name: /^Plan and billing Free · \d+ \/ \d+ scans$/ }),
  ).toBeVisible();
  await expect(list.getByRole("link", { name: /^Workspace / })).toBeVisible();
  await expect(list.getByRole("link", { name: "Security Set up" })).toBeVisible();
  // The long sections those rows replace are desktop-only; the rest stay.
  await expect(page.getByRole("heading", { name: "Plan and billing" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Privacy", exact: true })).toBeVisible();
  await expectNoSideScroll(page);
  for (const row of await list.getByRole("listitem").all()) {
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  const appearance = list.getByRole("button", { name: "Appearance System" });
  await appearance.click();
  const sheet = page.getByRole("dialog", { name: "Appearance" });
  await sheet.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  await page.keyboard.press("Escape");
  await expect(list.getByRole("button", { name: "Appearance Light" })).toBeFocused();
  await list.getByRole("button", { name: "Appearance Light" }).click();
  await page
    .getByRole("dialog", { name: "Appearance" })
    .getByRole("radio", { name: "System" })
    .click();
  await page.keyboard.press("Escape");

  await list.getByRole("link", { name: "Security Set up" }).click();
  await expect(page).toHaveURL(/\/app\/settings\/security$/);
});

/**
 * Records the animations of each view transition started, by pseudo-element and name, and how long
 * the page stayed frozen between the start and the animation.
 */
async function recordViewTransitions(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    const frozen: number[] = [];
    Object.assign(window, { __vt: seen, __frozen: frozen });
    const start = document.startViewTransition?.bind(document);
    if (!start) return;
    document.startViewTransition = ((arg: Parameters<typeof start>[0]) => {
      const startedAt = performance.now();
      const transition = start(arg);
      void transition.ready.then(() => {
        frozen.push(performance.now() - startedAt);
        for (const animation of document.getAnimations()) {
          const effect = animation.effect as KeyframeEffect | null;
          if (!effect?.pseudoElement?.startsWith("::view-transition")) continue;
          const name = (animation as CSSAnimation).animationName;
          seen.push(`${effect.pseudoElement} ${name} ${effect.getComputedTiming().duration}`);
        }
      });
      return transition;
    }) as typeof document.startViewTransition;
  });
}

const transitions = (page: Page) =>
  page.evaluate(() => (window as unknown as { __vt: string[] }).__vt);

test("a receipt slides in from Receipts and back out, fast", async ({ page }) => {
  await recordViewTransitions(page);
  await page.goto("/app/receipts");
  await page.getByRole("link", { name: "Phone Market" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/receipts/${receiptId}`));
  await expect
    .poll(() => transitions(page))
    .toContainEqual(expect.stringMatching(/new\(.+\) push-in 200$/));

  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect
    .poll(() => transitions(page))
    .toContainEqual(expect.stringMatching(/old\(.+\) push-out 160$/));
  // Back starts sliding as soon as the list commits, not when its 300 ms wait runs out.
  const frozen = await page.evaluate(() => (window as unknown as { __frozen: number[] }).__frozen);
  expect(frozen.at(-1)).toBeLessThan(200);
});

test("leaving a receipt for Home shows Home, not its loading skeletons", async ({ page }) => {
  await page.goto(`/app/receipts/${receiptId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0, { timeout: 15_000 });
});

/** Waits until no view transition is animating. */
async function expectNoViewTransition(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) =>
              (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"),
            ).length,
      ),
    )
    .toBe(0);
}

/** Back has landed, nothing is mid-transition or on a skeleton, and the list still opens a receipt. */
async function expectSettledOnReceipts(page: Page) {
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(page.getByRole("link", { name: "Phone Market" })).toBeVisible();
  await expect(page.locator("[data-pushed-screen]")).toHaveCount(0);
  await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
  await expectNoViewTransition(page);
  await page.getByRole("link", { name: "Phone Market" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
}

async function openReceiptFromList(page: Page) {
  await page.goto("/app/receipts");
  await page.getByRole("link", { name: "Phone Market" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
}

const withoutViewTransitions = (page: Page) =>
  page.addInitScript(() => {
    delete (Document.prototype as Partial<Document>).startViewTransition;
  });

/** Holds the page's own navigation responses for `pathname` (not prefetches) until released. */
async function holdNavigation(page: Page, matches: (pathname: string) => boolean) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => matches(url.pathname),
    async (route) => {
      const headers = route.request().headers();
      if (headers["rsc"] && !headers["next-router-prefetch"]) await held;
      await route.continue();
    },
  );
  return release;
}

test.describe("Back never gets stuck", () => {
  for (const api of ["with", "without"]) {
    test(`a double tap on Back steps back once, ${api} the View Transitions API`, async ({
      page,
    }) => {
      if (api === "without") await withoutViewTransitions(page);
      await openReceiptFromList(page);
      await page.getByRole("link", { name: "Back to Receipts" }).dblclick();
      await expectSettledOnReceipts(page);
    });
  }

  test("Back while the receipt is still loading lands on Receipts", async ({ page }) => {
    // Waits for the link's prefetch, so the tap commits the receipt's URL and app bar before its data.
    const prefetched = page.waitForResponse(
      (response) =>
        response.url().includes(`/app/receipts/${receiptId}`) &&
        Boolean(response.request().headers()["next-router-prefetch"]),
    );
    await page.goto("/app/receipts");
    await prefetched;
    const release = await holdNavigation(page, (path) => path.startsWith("/app/receipts/"));
    await page.getByRole("link", { name: "Phone Market" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/receipts/${receiptId}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Receipts" }).click();
    release();
    await expectSettledOnReceipts(page);
  });

  test("browser Back while Home is still loading returns to the receipt", async ({ page }) => {
    await openReceiptFromList(page);
    const release = await holdNavigation(page, (path) => path === "/app");
    await tabBar(page).getByRole("link", { name: "Home" }).click();
    await expect(page.locator('main [data-slot="skeleton"]').first()).toBeVisible();
    await page.goBack();
    release();
    await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
    await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Receipts" }).click();
    await expectSettledOnReceipts(page);
  });

  test("a second tap 50 to 150 ms after Back stays on Receipts", async ({ page }) => {
    for (const gap of [50, 100, 150]) {
      await openReceiptFromList(page);
      // Raw mouse clicks don't wait for the push-in to finish, and taps during it are dropped.
      await expectNoViewTransition(page);
      const box = (await page.getByRole("link", { name: "Back to Receipts" }).boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.click(x, y);
      await page.waitForTimeout(gap);
      // Back has landed by now, so this lands on the brand mark that replaced it.
      await page.mouse.click(x, y);
      await expectSettledOnReceipts(page);
    }
  });

  test("after a reload, Back slides out by a link", async ({ page }) => {
    await recordViewTransitions(page);
    await openReceiptFromList(page);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
    await page.getByRole("link", { name: "Back to Receipts" }).click();
    await expect
      .poll(() => transitions(page))
      .toContainEqual(expect.stringMatching(/old\(.+\) push-out 160$/));
    await expectSettledOnReceipts(page);
  });

  test("without the View Transitions API, Back is a plain history step", async ({ page }) => {
    await withoutViewTransitions(page);
    await openReceiptFromList(page);
    await page.getByRole("link", { name: "Back to Receipts" }).click();
    await expectSettledOnReceipts(page);
  });
});

test("after browser Back, the app bar's Back names the screen it goes to", async ({ page }) => {
  await openReceiptFromList(page);
  await tabBar(page).getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Home" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test.describe("on desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("a receipt fades in instead of sliding", async ({ page }) => {
    await recordViewTransitions(page);
    await page.goto("/app/receipts");
    await page.getByRole("link", { name: "Phone Market" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
    await expect
      .poll(() => transitions(page))
      .toContainEqual(expect.stringMatching(/new\(.+\) screen-fade-in 150$/));
    expect(await transitions(page)).not.toContainEqual(expect.stringMatching(/push-in/));
  });
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("pushing a receipt moves nothing", async ({ page }) => {
    await recordViewTransitions(page);
    await page.goto("/app/receipts");
    await page.getByRole("link", { name: "Phone Market" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/receipts/${receiptId}`));
    await expect(page.getByRole("heading", { level: 1, name: "Phone Market" })).toBeVisible();
    // React still starts a transition; nothing in it may take time.
    expect((await transitions(page)).filter((t) => !t.endsWith(" 0"))).toEqual([]);
  });
});
