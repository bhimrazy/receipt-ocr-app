import { expect, test } from "@playwright/test";
import {
  enrolAuthenticator,
  PASSWORD,
  signOut,
  signUp,
  totpCode,
  uniqueEmail,
  waitForAuthForm,
} from "./helpers";

async function passwordStep(page: import("@playwright/test").Page, email: string) {
  await page.goto("/sign-in");
  await waitForAuthForm(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in\/two-factor/);
  await waitForAuthForm(page);
}

test("turn on two-step sign-in, then sign in with a code and with a backup code", async ({
  page,
}) => {
  const email = uniqueEmail("totp");
  await signUp(page, email);
  const { key, backupCodes } = await enrolAuthenticator(page, email);
  expect(backupCodes).toHaveLength(10);
  await signOut(page);

  // The code page refuses a wrong code in plain words, then accepts the app's code.
  await passwordStep(page, email);
  // The sixth digit submits by itself; a wrong code clears the field and keeps focus on it.
  const codeField = page.getByLabel("Authentication code");
  await codeField.pressSequentially("000000");
  await expect(page.getByText("That code isn't right.")).toBeVisible();
  await expect(codeField).toHaveValue("");
  await expect(codeField).toBeFocused();
  await codeField.pressSequentially(totpCode(key));
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
  await signOut(page);

  await passwordStep(page, email);
  await page.getByRole("button", { name: "Use a backup code" }).click();
  await page.getByLabel("Backup code").fill(backupCodes[0]!);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
});

test("new backup codes need a fresh 'confirm it's you' check", async ({ page }) => {
  const email = uniqueEmail("stepup");
  await signUp(page, email);
  const { key } = await enrolAuthenticator(page, email);

  await page.getByRole("button", { name: "New backup codes" }).click();
  await expect(page.getByLabel("Your password")).toHaveAccessibleDescription(
    /^Your old backup codes will stop working\. Next time you sign in with your password, even here/,
  );
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Make new codes" }).click();

  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Code from your app").pressSequentially(totpCode(key));
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("list", { name: "Backup codes" }).getByRole("listitem")).toHaveCount(
    10,
  );
});

test("signing out other devices ends a sign-in waiting for its code", async ({ page, browser }) => {
  const email = uniqueEmail("waiting");
  await signUp(page, email);
  const { key } = await enrolAuthenticator(page, email);
  const elsewhere = await browser.newContext();
  const other = await elsewhere.newPage();
  await passwordStep(other, email);

  await page.getByRole("button", { name: "Sign out other devices" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Sign out other devices?" });
  await dialog.getByRole("button", { name: "Sign out other devices" }).click();
  await expect(dialog).toBeHidden();

  await other.getByLabel("Authentication code").pressSequentially(totpCode(key));
  await expect(
    other.getByRole("alert").filter({ hasText: "This sign-in has ended." }),
  ).toBeVisible();
  // Nothing on the form can work now, so only the way back is left, and it has the focus.
  await expect(other.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await expect(other.locator("form")).toHaveCount(0);
  const again = other.getByRole("link", { name: "Sign in again" });
  await expect(again).toBeFocused();
  await expect(again).toHaveAccessibleDescription("This sign-in has ended.");
  await again.click();
  await expect(other).toHaveURL(/\/sign-in$/);
  await elsewhere.close();
});

test("the code page sends you back to sign in without a password step", async ({ page }) => {
  await page.goto("/sign-in/two-factor");
  await expect(page).toHaveURL(/\/sign-in$/);
});
