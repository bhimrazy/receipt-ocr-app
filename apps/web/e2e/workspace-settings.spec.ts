import { expect, test, type Page } from "@playwright/test";
import { markSteppedUp, openPage, query, seedReceipts, signUp, uniqueEmail } from "./helpers";

const PAGE = "/app/settings/members";
/** The workspace every new account starts with. */
const OWN = "E2E User's Workspace";

/** A second workspace, owned by someone else, which `email` joins with `role` and has open. */
const joinWorkspace = (email: string, name: string, role: "admin" | "member") =>
  query(async (sql) => {
    const id = uniqueEmail("workspace");
    const owner = uniqueEmail("workspace-owner");
    await sql`insert into "user" (id, name, email, email_verified)
              values (${owner}, 'Olive Owner', ${owner}, true)`;
    await sql`insert into organization (id, name, slug, created_at) values (${id}, ${name}, ${id}, now())`;
    await sql`insert into member (id, organization_id, user_id, role, created_at)
              values (${owner}, ${id}, ${owner}, 'owner', now())`;
    await sql`insert into member (id, organization_id, user_id, role, created_at)
              select ${id}, ${id}, id, ${role}, now() from "user" where email = ${email}`;
    await sql`update session set active_organization_id = ${id}
              where user_id = (select id from "user" where email = ${email})`;
    return { id, owner };
  });

/** The sidebar's switcher, or the name in the phone's top bar. */
const switcher = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^Workspace: ${name} ?\\. Switch workspace$`) });

test("an owner renames the workspace, and the switcher follows", async ({ page }) => {
  await signUp(page, uniqueEmail("rename"));
  await openPage(page, PAGE);
  // By role: the "Saved the workspace name" toast matches the label too.
  const name = page.getByRole("textbox", { name: "Workspace name" });
  await name.fill("<Acme>");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Remove < and > from the name.")).toBeVisible();

  await name.fill("  Acme Books ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved the workspace name")).toBeVisible();
  await expect(switcher(page, "Acme Books")).toBeVisible();
  await expect(name).toHaveValue("Acme Books");
  // On their own, there is nobody to leave it to.
  await expect(page.getByRole("button", { name: "Leave workspace" })).toHaveCount(0);
});

test("a member can only leave, and lands in their own workspace", async ({ page }) => {
  const email = uniqueEmail("leave");
  await signUp(page, email);
  await joinWorkspace(email, "Corner Shop", "member");
  await openPage(page, PAGE);
  await expect(page.getByLabel("Workspace name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete workspace" })).toHaveCount(0);

  await page.getByRole("button", { name: "Leave workspace" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave Corner Shop?" });
  await expect(dialog.getByRole("button", { name: "Stay" })).toBeFocused();
  await expect(dialog.getByText(`You'll go to ${OWN} next.`)).toBeVisible();
  await dialog.getByRole("button", { name: "Leave workspace" }).click();

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText("You left Corner Shop")).toBeVisible();
  await expect(page.getByText(`You're now in ${OWN}.`)).toBeVisible();
  await expect(switcher(page, OWN)).toBeVisible();
  await expect(page.locator("#main-content")).toBeFocused();
});

test("a manager can rename, but sees no owner-only controls", async ({ page }) => {
  const email = uniqueEmail("manager");
  await signUp(page, email);
  const { owner } = await joinWorkspace(email, "Corner Shop", "admin");
  await openPage(page, PAGE);
  await expect(page.getByLabel("Workspace name")).toHaveValue("Corner Shop");
  await expect(page.getByRole("button", { name: "Delete workspace" })).toHaveCount(0);
  await expect(page.getByText(owner, { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: `Role for ${owner}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Remove ${owner}` })).toHaveCount(0);

  await page.getByRole("combobox", { name: "Role", exact: true }).click();
  await expect(page.getByRole("option")).toHaveText([/^Member/, /^Manager/]);
});

test("an owner deletes their only workspace with the keyboard on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = uniqueEmail("delete");
  await signUp(page, email);
  await seedReceipts(email, ["Corner Shop"]);
  // Two spaces, which HTML would show as one: the dialog has to show the name as it is typed.
  const name = "Pat's  Books";
  await query(
    (sql) => sql`update organization set name = ${name} where id in (
      select organization_id from member m join "user" u on u.id = m.user_id where u.email = ${email})`,
  );
  await openPage(page, PAGE);

  const button = page.getByRole("button", { name: "Delete workspace" });
  const dialog = page.getByRole("alertdialog");
  await button.press("Enter");
  await expect(
    dialog.getByText("This deletes 1 receipt and its photo. You can't undo this."),
  ).toBeVisible();
  await expect(dialog.getByText("This is your only workspace")).toBeVisible();
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();

  // Closing the identity check deletes nothing and says so.
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("Pat’s  Books");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Delete workspace" })).toBeFocused();
  await page.keyboard.press("Enter");
  const check = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(check.getByRole("button", { name: "Email me a code" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByText("Nothing was deleted. Confirm it's you to continue."),
  ).toBeVisible();

  // The e2e build has no mailer, so the check is recorded as passed.
  await markSteppedUp(email);
  await dialog.getByRole("button", { name: "Delete workspace" }).press("Enter");
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText("We made you a new, empty workspace.")).toBeVisible();
  await expect(switcher(page, OWN)).toBeVisible();
  const names = await query(
    (sql) => sql`select o.name from organization o join member m on m.organization_id = o.id
      join "user" u on u.id = m.user_id where u.email = ${email}`,
  );
  expect(names.map((row) => row.name)).toEqual([OWN]);
});

for (const [screen, use] of [
  ["a short screen", { viewport: { width: 390, height: 400 } }],
  ["a touch screen", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
] as const) {
  test.describe(`on ${screen}`, () => {
    test.use(use);

    test("a dialog that asks for text opens at the top", async ({ page }) => {
      const email = uniqueEmail("dialog-top");
      await signUp(page, email);
      await seedReceipts(email, ["Corner Shop"]);
      for (const [path, label, title] of [
        [PAGE, "Delete workspace", `Delete ${OWN}?`],
        ["/app/settings", "Delete account", "Delete your account?"],
      ] as const) {
        await openPage(page, path);
        await page.getByRole("button", { name: label }).click();
        const dialog = page.getByRole("alertdialog");
        const heading = dialog.getByRole("heading", { name: title });
        await expect(heading).toBeFocused();
        await expect(heading).toBeInViewport({ ratio: 1 });
        await page.keyboard.press("Tab");
        await expect(dialog.getByRole("textbox")).toBeFocused();
      }
    });
  });
}
