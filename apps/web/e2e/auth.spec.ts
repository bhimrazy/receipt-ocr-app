import { expect, test } from "@playwright/test";
import postgres from "postgres";
import {
  giveFreshClientIp,
  PASSWORD,
  signIn,
  signUpWithForm,
  uniqueEmail,
  waitForAuthForm,
} from "./helpers";

test("sign-in explains a wrong password in plain words", async ({ page }) => {
  await page.goto("/sign-in");
  await waitForAuthForm(page);
  await page.getByLabel("Email").fill(uniqueEmail("nobody"));
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("don't match an account");
});

test("sign-up shows the password rule before submitting and can reveal the password", async ({
  page,
}) => {
  await page.goto("/sign-up");
  const password = page.getByLabel("Password", { exact: true });
  await expect(page.getByText("At least 8 characters")).toBeVisible();
  await password.fill("long-enough");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
});

test("sign-up with a taken email points to sign in", async ({ page, browser }) => {
  const email = uniqueEmail("taken");
  await signUpWithForm(page, email);

  const fresh = await browser.newPage();
  await fresh.goto("/sign-up");
  await fresh.getByLabel("Name").fill("Second Person");
  await fresh.getByLabel("Email").fill(email);
  await fresh.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await fresh.getByRole("button", { name: "Create account" }).click();
  await expect(fresh.getByRole("main").getByRole("alert")).toContainText("already exists");
  await fresh.getByRole("link", { name: "Sign in instead" }).click();
  await expect(fresh).toHaveURL(/\/sign-in/);
  await fresh.close();
});

test("sign-up refuses a throwaway address next to the field and keeps what was typed", async ({
  page,
}) => {
  await giveFreshClientIp(page);
  await page.goto("/sign-up");
  await waitForAuthForm(page);
  await page.getByLabel("Name").fill("Someone");
  const email = page.getByLabel("Email");
  await email.fill("someone@mailinator.com");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(email).toHaveAccessibleDescription(/use a permanent email address/);
  await expect(email).toBeFocused();
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(PASSWORD);
  await email.fill(uniqueEmail("permanent"));
  await expect(email).not.toHaveAttribute("aria-invalid");
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/app(\/|\?|$)/);
});

test("using a different email after sign-up keeps the password", async ({ page }) => {
  // This server doesn't require confirmation, so answer the way one that does would.
  await page.route("**/api/auth/sign-up/email", (route) =>
    route.fulfill({ json: { token: null, user: { id: "u1" } } }),
  );
  await page.goto("/sign-up");
  await waitForAuthForm(page);
  await page.getByLabel("Name").fill("Someone");
  await page.getByLabel("Email").fill("typo@example.com");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeFocused();
  await page.getByRole("button", { name: "Use a different email" }).click();
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveValue("typo@example.com");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(PASSWORD);
});

test("forgot password confirms without revealing whether the account exists", async ({ page }) => {
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(uniqueEmail("forgot"));
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
});

test("a reset link without a token says it can't be used", async ({ page }) => {
  await page.goto("/reset-password");
  await expect(page.getByRole("heading", { name: "This reset link can't be used" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toHaveAttribute(
    "href",
    "/forgot-password",
  );
});

test("an invited person signs up, confirms their email and joins the workspace", async ({
  page,
  browser,
  baseURL,
}) => {
  await signUpWithForm(page, uniqueEmail("owner"));
  const invitee = uniqueEmail("invitee");
  const orgs = (await (await page.request.get("/api/auth/organization/list")).json()) as {
    id: string;
  }[];
  const res = await page.request.post("/api/auth/organization/invite-member", {
    data: { email: invitee, role: "admin", organizationId: orgs[0]!.id },
    headers: { origin: baseURL! },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { id } = (await res.json()) as { id: string };

  const guest = await browser.newPage();
  await guest.goto(`/accept-invitation/${id}`);
  await expect(guest).toHaveURL(/\/sign-in\?redirect=/);
  await expect(guest.getByRole("main").getByRole("status")).toContainText("accept your invitation");
  await guest.getByRole("link", { name: "Create an account" }).click();
  await guest.getByLabel("Name").fill("Invited Person");
  await guest.getByLabel("Email").fill(invitee);
  await guest.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await guest.getByRole("button", { name: "Create account" }).click();

  // Better Auth only lets a confirmed address answer an invitation.
  await expect(guest).toHaveURL(new RegExp(`/accept-invitation/${id}`));
  await expect(guest.getByRole("heading", { name: "Confirm your email first" })).toBeVisible();

  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update "user" set email_verified = true where email = ${invitee}`;
    // Sign in again so the session reflects the confirmed address.
    await guest.context().clearCookies();
    await signIn(guest, invitee);

    const refused = guest.getByRole("heading", { name: "This invitation can't be used" });
    const nextStep = guest.getByText("Ask an owner of the workspace for a new one.");

    // An inviter who has left: the page says so as it loads.
    const [left] = await sql`delete from member where organization_id = ${orgs[0]!.id} returning *`;
    await guest.goto(`/accept-invitation/${id}`);
    await expect(refused).toBeFocused();
    await expect(nextStep).toBeVisible();
    await expect(guest.getByRole("button", { name: /^Join / })).toHaveCount(0);
    await sql`insert into member ${sql(left!)}`;

    // One whose role is lowered while the page is open: after Join.
    await guest.goto(`/accept-invitation/${id}`);
    await expect(guest.getByText(invitee)).toBeVisible();
    await expect(guest.getByText("Manager", { exact: true })).toBeVisible();
    const setInviter = (role: string) =>
      sql`update member set role = ${role} where organization_id = ${orgs[0]!.id}`;
    await setInviter("member");
    await guest.getByRole("button", { name: /^Join / }).click();
    await expect(refused).toBeFocused();
    await expect(nextStep).toBeVisible();
    await setInviter("owner");
  } finally {
    await sql.end();
  }

  await guest.goto(`/accept-invitation/${id}`);
  await expect(guest.getByText(invitee)).toBeVisible();
  await guest.getByRole("button", { name: /^Join / }).click();
  await expect(guest).toHaveURL(/\/app(\/|\?|$)/);
  await guest.close();
});
