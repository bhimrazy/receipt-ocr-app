import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signUp, uniqueEmail, waitForHydrated } from "./helpers";

test("signing out other devices mentions the two-step code only when it applies", async ({
  page,
}) => {
  const email = uniqueEmail("password-code");
  await signUp(page, email);
  await page.goto("/app/settings");
  const box = page.getByRole("checkbox", { name: "Sign out other devices" });
  const line =
    "Next time you sign in with your password, even here, you'll need your authenticator app or a backup code.";
  await waitForHydrated(box);
  await expect(box).toBeChecked();
  await expect(page.getByText(line)).toHaveCount(0);

  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update "user" set two_factor_enabled = true where email = ${email}`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await waitForHydrated(box);
  await expect(page.getByText(line)).toBeVisible();
  await expect(box).toHaveAccessibleDescription(line);
  await box.uncheck();
  await expect(page.getByText(line)).toHaveCount(0);
  await expect(box).toHaveAccessibleDescription("");
  await box.check();
  await expect(page.getByText(line)).toBeVisible();
});
