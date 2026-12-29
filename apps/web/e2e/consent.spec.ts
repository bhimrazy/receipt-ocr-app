import { expect, test } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers";

// Default build: no GA measurement id. The card and PostHog are in visitor-analytics.spec.ts.
test.skip(Boolean(process.env.E2E_GA), "default build only");

test("a visitor who has answered isn't asked, and the footer opens cookie settings", async ({
  page,
}) => {
  const google: string[] = [];
  page.on("request", (r) => {
    if (/google(tagmanager|-analytics)\.com/.test(r.url())) google.push(r.url());
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Cookie question" })).toHaveCount(0);

  const settings = page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" });
  await settings.click();
  const dialog = page.getByRole("dialog", { name: "Cookie settings" });
  // playwright.config.ts saves a "Reject all" for every test.
  for (const name of ["Cookie-free visit counts", "Returning-visitor cookie"]) {
    await expect(dialog.getByRole("switch", { name })).not.toBeChecked();
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
  expect(google).toEqual([]);
});

test("the cookie policy lists what the app stores", async ({ page }) => {
  await page.goto("/cookies");
  await expect(page.getByRole("heading", { level: 1, name: "Cookie policy" })).toBeVisible();
  for (const name of ["better-auth.session_token", "signed_in_hint", "consent"]) {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("ph_*_posthog", { exact: true })).toHaveCount(2);
  // GA isn't configured in this build, so its cookies aren't listed.
  await expect(page.getByText("_ga", { exact: true })).toHaveCount(0);
  await page.goto("/privacy");
  await expect(page.getByRole("link", { name: "Cookie policy" })).toHaveAttribute(
    "href",
    "/cookies",
  );
});

test("Cookie settings in the account menu opens the dialog and Escape returns focus to the trigger", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("cookie-menu"));
  const trigger = page.getByRole("button", { name: "Account menu" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Cookie settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Cookie settings" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("pages where analytics may run send only their origin as Referer; the app keeps the default", async ({
  page,
  request,
}) => {
  for (const path of ["/", "/sign-in"]) {
    expect((await request.get(path)).headers()["referrer-policy"], path).toBe("origin");
  }
  await signUp(page, uniqueEmail("referrer"));
  const app = await page.goto("/app");
  expect(app!.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
});
