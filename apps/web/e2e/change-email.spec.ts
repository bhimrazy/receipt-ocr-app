import { expect, type Page, test } from "@playwright/test";
import {
  linkToken,
  PASSWORD,
  query,
  signUp,
  uniqueEmail,
  waitForAuthForm,
  waitForHydrated,
} from "./helpers";

const emailOf = (id: string) =>
  query(async (sql) => {
    const [row] = await sql`select email from "user" where id = ${id}`;
    return row?.email as string;
  });

/** The link the new address gets, signed as Better Auth signs it: no mail is sent here. */
async function newAddressLink(email: string, newEmail: string) {
  const [row] = await query((sql) => sql`select id from "user" where email = ${email}`);
  const id = row!.id as string;
  const token = linkToken({
    email,
    updateTo: newEmail,
    requestType: "change-email-verification",
    userId: id,
  });
  return { id, link: `/api/auth/verify-email?token=${token}&callbackURL=%2F` };
}

async function fillSignIn(page: Page, email: string) {
  await waitForAuthForm(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("a link opened in another browser changes the email only after sign-in and a press", async ({
  page,
  browser,
}) => {
  const email = uniqueEmail("change");
  const newEmail = `new-${email}`;
  await signUp(page, email);
  const { id, link } = await newAddressLink(email, newEmail);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const other = await context.newPage();
  await other.goto(link);
  await expect(other).toHaveURL("/sign-in?redirect=%2Fchange-email");
  const notice = other.getByText("Use your current address, not the new one.");
  await expect(notice).toBeVisible();
  await expect(other.locator(":focus")).toContainText("Sign in to continue changing your email.");
  await expect(other.getByText("New to ReceiptOCR?")).toHaveCount(0);

  await fillSignIn(other, email);
  await expect(other).toHaveURL("/change-email");
  await expect(other.getByRole("heading", { name: "Finish changing your email?" })).toBeFocused();
  await expect(other.getByText(newEmail, { exact: true })).toBeVisible();
  expect(await emailOf(id)).toBe(email);

  const change = other.getByRole("button", { name: "Change email" });
  await waitForHydrated(change);
  await change.click();
  await expect(other).toHaveURL("/app/settings#email-heading");
  await expect(other.getByText(`Your email is now ${newEmail}.`)).toBeVisible();
  await expect(other.locator(":focus")).toContainText("Your email is now");
  expect(await emailOf(id)).toBe(newEmail);
  await context.close();
});

test("a link opened while another account is signed in waits for the right one", async ({
  page,
}) => {
  const owner = uniqueEmail("change-owner");
  const newEmail = `new-${owner}`;
  await signUp(page, owner);
  const { id, link } = await newAddressLink(owner, newEmail);
  await page.context().clearCookies({ name: /session_token/ });
  const visitor = uniqueEmail("change-visitor");
  await signUp(page, visitor);

  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: "This link is for a different account" }),
  ).toBeFocused();
  await expect(page.getByText(visitor)).toBeVisible();
  await expect(page.getByText(owner)).toHaveCount(0);
  const switchAccount = page.getByRole("button", { name: "Sign out and switch account" });
  await waitForHydrated(switchAccount);
  await switchAccount.click();
  await expect(page).toHaveURL("/sign-in?redirect=%2Fchange-email");
  await fillSignIn(page, owner);
  await expect(page.getByRole("heading", { name: "Finish changing your email?" })).toBeFocused();
  expect(await emailOf(id)).toBe(owner);
});
