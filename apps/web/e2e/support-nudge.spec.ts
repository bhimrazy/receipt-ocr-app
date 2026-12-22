import { expect, test } from "@playwright/test";

// `?nudge` shows the page's line at once off the production host; the timing and memory rules
// are unit-tested in tests/lib/support-nudge.test.ts.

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
  const box = (await dismiss.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);

  await dismiss.focus();
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(page.locator('[data-slot="support-launcher"]')).toBeFocused();

  await page.reload();
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
});

test("legal pages never get a nudge", async ({ page }) => {
  await page.goto("/privacy?nudge");
  await expect(page.locator('[data-slot="support-launcher"]')).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-slot="support-nudge"]')).toHaveCount(0);
});
