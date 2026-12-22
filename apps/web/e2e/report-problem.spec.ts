import { expect, test } from "@playwright/test";
import { seedReceipts, signUp, uniqueEmail } from "./helpers";

test("Help and feedback opens the support form from the launcher, Settings and the account menu", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("help"));
  const dialog = page.getByRole("dialog", { name: "Help and feedback" });
  const launcher = page.locator('[data-slot="support-launcher"]');

  await page.goto("/app/settings");
  await expect(launcher).toHaveAccessibleName("Help and feedback");
  await launcher.click();
  await expect(dialog).toHaveAccessibleDescription(
    "Questions, bugs or ideas? We read every message.",
  );
  await expect(launcher).toHaveAccessibleName("Close help and feedback");
  await launcher.click();
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();

  await page.getByRole("main").getByRole("button", { name: "Help and feedback" }).click();
  await expect(dialog.getByRole("button", { name: "Question" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(dialog.getByText("We'll see which receipt this is about.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Help and feedback" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("button", { name: "Help and feedback" })
    .click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Account and workspace" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Help and feedback" }).click();
  await expect(dialog).toBeVisible();
});

test("Report a problem opens the support form about that receipt, from the menu and the phone sheet", async ({
  page,
}) => {
  const email = uniqueEmail("report");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Report Test Shop"]);

  await page.goto(`/app/receipts/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report Test Shop");

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  const dialog = page.getByRole("dialog", { name: "Help and feedback" });
  await expect(dialog.getByRole("button", { name: "Problem" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(dialog.getByText("We'll see which receipt this is about.")).toBeVisible();
  await expect(dialog.getByLabel("Email", { exact: true })).toHaveValue(email);

  await dialog.getByLabel("Message").fill("The total on this receipt is wrong.");
  // The e2e server has no support inbox, so the route would answer 503; only the request is under test here.
  let sent: unknown;
  await page.route("**/api/contact", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  await dialog.getByRole("button", { name: /Send message/ }).click();
  await expect(dialog.getByText("Your message is on its way.")).toBeVisible();
  expect(sent).toMatchObject({ topic: "problem", receiptId: id });
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "Receipt actions" }).click();
  await page.getByRole("button", { name: "Report a problem" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Help and feedback" })
      .getByText("We'll see which receipt this is about."),
  ).toBeVisible();
});

test("on phones the launcher sits above the tab bar, and stays off the Scan page and selection", async ({
  page,
}) => {
  const email = uniqueEmail("launcher");
  await signUp(page, email);
  await seedReceipts(email, ["Launcher Test Shop"]);
  await page.setViewportSize({ width: 390, height: 844 });
  const launcher = page.locator('[data-slot="support-launcher"]');

  await page.goto("/app");
  await expect(launcher).toBeVisible();
  const box = (await launcher.boundingBox())!;
  const bar = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);

  await page.goto("/app/upload");
  await expect(page.getByRole("heading", { name: "Add receipts" })).toBeVisible();
  await expect(launcher).toBeHidden();

  await page.goto("/app/receipts");
  await expect(launcher).toBeVisible();
  await page.getByRole("button", { name: "Select" }).click();
  await expect(page.getByRole("toolbar", { name: "Selected receipts" })).toBeVisible();
  await expect(launcher).toBeHidden();
});

test("on a wide screen the launcher stays off the selection bar", async ({ page }) => {
  const email = uniqueEmail("launcher-wide");
  await signUp(page, email);
  await seedReceipts(email, ["Wide Shop 01", "Wide Shop 02"]);
  const launcher = page.locator('[data-slot="support-launcher"]');

  await page.goto("/app/receipts");
  await expect(launcher).toBeVisible();
  await page.getByRole("checkbox", { name: "Select Wide Shop 01" }).check();
  await expect(page.getByRole("toolbar", { name: "Selected receipts" })).toBeVisible();
  await expect(launcher).toBeHidden();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(launcher).toBeVisible();
});
