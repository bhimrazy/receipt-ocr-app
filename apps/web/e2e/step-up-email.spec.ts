import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { markSteppedUp, PASSWORD, signUp, uniqueEmail, waitForHydrated } from "./helpers";

async function changePassword(page: import("@playwright/test").Page, from: string, to: string) {
  await waitForHydrated(page.getByLabel("Current password"));
  await page.getByLabel("Current password").fill(from);
  await page.getByLabel("New password").fill(to);
  await page.getByRole("button", { name: "Change password" }).click();
}

test("each Settings password field can be shown and hidden", async ({ page }) => {
  await signUp(page, uniqueEmail("password-toggle"));
  await page.goto("/app/settings");

  for (const name of ["Current password", "New password"]) {
    const input = page.getByLabel(name, { exact: true });
    const toggle = input.locator("xpath=following-sibling::button");
    await waitForHydrated(input);
    await input.fill("hunter22-test");
    await expect(input).toHaveAttribute("type", "password");
    await toggle.click();
    await expect(input).toHaveAttribute("type", "text");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(input).toHaveAttribute("type", "password");
  }
  await expect(page.getByText("Changed your password")).toHaveCount(0);
});

test("without a second factor, a password change right after sign-up asks for the emailed code", async ({
  page,
}) => {
  const email = uniqueEmail("email-stepup");
  await signUp(page, email);
  await page.goto("/app/settings");

  // Just signed up, yet the change still asks; the only way offered is the emailed code.
  await changePassword(page, PASSWORD, `${PASSWORD}-2`);
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(`We'll email a 6-digit code to ${email}.`)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Email me a code" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /sign in again/i })).toHaveCount(0);
  await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Changed your password")).toHaveCount(0);

  // The e2e build has no mailer; with the check recorded as passed, the change goes through.
  await markSteppedUp(email);
  await changePassword(page, PASSWORD, `${PASSWORD}-2`);
  await expect(page.getByText("Changed your password")).toBeVisible();
});

test("cancelling the check after picking a role returns to that member's role", async ({
  page,
}) => {
  const email = uniqueEmail("role-owner");
  const other = uniqueEmail("role-member");
  await signUp(page, email);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`insert into "user" (id, name, email, email_verified)
              values (${other}, 'Role Member', ${other}, true)`;
    await sql`insert into member (id, organization_id, user_id, role, created_at)
              select ${other}, m.organization_id, ${other}, 'member', now()
              from member m join "user" u on u.id = m.user_id where u.email = ${email}`;
  } finally {
    await sql.end();
  }
  await page.goto("/app/settings/members");
  const role = page.getByRole("combobox", { name: `Role for ${other}` });
  await waitForHydrated(role);
  await role.click();
  await page.getByRole("option", { name: /^Owner/ }).click();

  // The option that was chosen is gone with its list by now, so focus can't return to it.
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(role).toBeFocused();
  await expect(role).toContainText("Member");
});
