import { expect, test } from "@playwright/test";

// `?nudge` shows the page's line at once off the production host. The first test runs the real
// timer and memory; their rules are unit-tested in tests/lib/support-nudge.test.ts.

test("the nudge shows after 30 seconds, and not again on the next load", async ({ page }) => {
  await page.clock.install();
  await page.goto("/pricing");
  const note = page.locator('[data-slot="support-nudge"]');
  await expect(page.locator('[data-slot="support-launcher"]')).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect(note).toHaveCount(0);
  // Steps, because the timer starts at hydration, which may come after the first jump.
  await expect(async () => {
    await page.clock.fastForward(10_000);
    await expect(note).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });

  // The note leaves room for taps on the page beside the launcher.
  const launcherBox = (await page.locator('[data-slot="support-launcher"]').boundingBox())!;
  const beside = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest(".fixed") === null,
    [launcherBox.x - 40, launcherBox.y + launcherBox.height / 2],
  );
  expect(beside).toBe(true);

  await page.reload();
  await expect(page.locator('[data-slot="support-launcher"]')).toBeVisible();
  for (let i = 0; i < 6; i++) {
    await page.clock.fastForward(10_000);
    await page.waitForTimeout(300);
    await expect(note).toHaveCount(0);
  }
});

test("the pricing nudge opens the support form on Plans & limits", async ({ page }) => {
  await page.goto("/pricing?nudge");
  const note = page.locator('[data-slot="support-nudge"]');
  const line = note.getByRole("button", { name: "Questions about plans? Ask us." });
  await expect(line).toBeVisible();
  // Announced once, politely, without taking focus.
  await expect(
    page.locator('[aria-live="polite"]', { hasText: "Questions about plans?" }),
  ).toHaveCount(1);
  await expect(line).not.toBeFocused();

  await line.click();
  const form = page.getByRole("dialog", { name: "Help and feedback" });
  await expect(form.getByRole("button", { name: "Plans & limits" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(note).toHaveCount(0);
});

test("a use-case nudge dismisses with its X or Escape, leaving focus on the launcher", async ({
  page,
}) => {
  await page.goto("/use-cases?nudge");
  const note = page.locator('[data-slot="support-nudge"]');
  await expect(
    note.getByRole("button", { name: "Not sure it fits your receipts? Ask us." }),
  ).toBeVisible();
  const dismiss = note.getByRole("button", { name: "Dismiss" });
  // 44 px targets that don't overlap each other or the launcher.
  const lineBox = (await note.getByRole("button").first().boundingBox())!;
  const box = (await dismiss.boundingBox())!;
  const launcherBox = (await page.locator('[data-slot="support-launcher"]').boundingBox())!;
  expect(Math.min(box.width, box.height, lineBox.height)).toBeGreaterThanOrEqual(44);
  expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(box.x);
  expect(Math.max(box.y + box.height, lineBox.y + lineBox.height)).toBeLessThanOrEqual(
    launcherBox.y,
  );

  await dismiss.focus();
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(page.locator('[data-slot="support-launcher"]')).toBeFocused();

  await page.reload();
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
});

test("on a phone the nudge waits for the menu to close, and leaves when it opens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The hero hides the launcher, which holds the note back until the menu is open.
  await page.goto("/?nudge");
  const note = page.locator('[data-slot="support-nudge"]');
  const launcher = page.locator('[data-slot="support-launcher"]');
  await expect(launcher).toHaveAttribute("inert");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.evaluate(() => window.scrollTo(0, 2000));
  await expect(launcher).not.toHaveAttribute("inert");
  // The preview retries every 500 ms.
  await page.waitForTimeout(1_500);
  await expect(note).toHaveCount(0);

  await page.getByRole("button", { name: "Close menu" }).click();
  await expect(note).toBeVisible();
  await page.getByRole("button", { name: "Open menu" }).click();
  // Well inside the 8 s after which it would leave anyway.
  await expect(note).toHaveCount(0, { timeout: 2_000 });
});

test("legal pages never get a nudge", async ({ page }) => {
  await page.goto("/privacy?nudge");
  await expect(page.locator('[data-slot="support-launcher"]')).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-slot="support-nudge"]')).toHaveCount(0);
});
