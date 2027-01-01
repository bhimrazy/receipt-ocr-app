import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { PASSWORD, uniqueEmail } from "./helpers";

// Needs a build with NEXT_PUBLIC_TURNSTILE_SITE_KEY set and a server with TURNSTILE_SECRET_KEY:
// `scripts/test.sh --turnstile` does both with Cloudflare's test keys. E2E_TURNSTILE says which
// secret the server runs with: "pass" (always passes) or "fail" (always rejects).
const mode = process.env.E2E_TURNSTILE;

test.describe("with Turnstile on and a passing secret", () => {
  test.skip(mode !== "pass", "E2E_TURNSTILE=pass only");

  test("sign-up waits for the check, then creates the account", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("E2E User");
    await page.getByLabel("Email").fill(uniqueEmail("turnstile"));
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await expect(page.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/app(\/|\?|$)/);
  });

  test("the forgot-password form passes the check too", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(uniqueEmail("turnstile-forgot"));
    await expect(page.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
  });

  test("a submit before the check finishes says to wait instead of calling the server", async ({
    page,
  }) => {
    // Hold Cloudflare's script back so no token can arrive.
    await page.route("**/challenges.cloudflare.com/turnstile/v0/api.js*", (route) => route.abort());
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(uniqueEmail("turnstile-early"));
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("main").getByRole("alert").first()).toContainText(/security check/);
  });

  test("the support form's message gets past the check", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Help and feedback" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
    await dialog.getByLabel("Name", { exact: true }).fill("E2E Visitor");
    const email = uniqueEmail("turnstile-contact");
    await dialog.getByLabel("Email", { exact: true }).fill(email);
    await dialog.getByLabel("Message").fill("Does the contact form pass the check?");
    await expect(dialog.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    const reply = page.waitForResponse("**/api/contact");
    await dialog.getByRole("button", { name: "Send message" }).click();
    // A missing or rejected token is a 400 or 403 and stores nothing.
    expect((await reply).status()).toBe(200);
    await expect(dialog.getByRole("status")).toContainText("Your message is on its way");
    const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
    try {
      const rows = await sql`select kind, source from support_messages where email = ${email}`;
      expect(rows).toEqual([{ kind: "question", source: "public" }]);
    } finally {
      await sql.end();
    }
  });

  test("the product updates form passes the check and asks the visitor to check their inbox", async ({
    page,
  }) => {
    const checkRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("challenges.cloudflare.com")) checkRequests.push(request.url());
    });
    await page.goto("/", { waitUntil: "networkidle" });
    // The form is far below the fold: the check loads when it's near, not with the page.
    expect(checkRequests).toEqual([]);
    const section = page.getByRole("region", { name: "Hear when something new ships" });
    await section.getByLabel("Email address").fill(uniqueEmail("turnstile-updates"));
    await expect(section.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await section.getByRole("button", { name: "Subscribe" }).click();
    await expect(section.getByRole("status")).toContainText("Check your inbox");
  });

  test("the pricing question's opt-in is unticked and joins its own list without the answer", async ({
    page,
  }) => {
    await page.goto("/pricing");
    await page.getByRole("button", { name: "It doesn't matter to me" }).click();
    const optIn = page.getByRole("checkbox", { name: "Email me if you build it" });
    await expect(optIn).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Notify me" })).toHaveCount(0);
    await optIn.check();
    await page.getByLabel("Email address").fill(uniqueEmail("turnstile-interest"));
    await expect(page.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    const request = page.waitForRequest("**/api/newsletter/subscribe");
    await page.getByRole("button", { name: "Notify me" }).click();
    const body = JSON.parse((await request).postData() ?? "{}") as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["company", "email", "list"]);
    expect(body.list).toBe("on_device");
    await expect(page.getByRole("status").filter({ hasText: "Check your inbox" })).toBeVisible();
  });

  test("an early error clears once Cloudflare shows its check", async ({ page }) => {
    // A stand-in for Cloudflare's script whose callbacks the test fires itself.
    await page.route("**/challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = {
            render(node, options) { window.__check = options; return "1"; },
            reset() {},
            remove() {},
          };`,
      }),
    );
    await page.goto("/forgot-password");
    const fire = (name: string) =>
      page.evaluate(
        (callback) =>
          (window as unknown as { __check: Record<string, () => void> }).__check[callback]!(),
        name,
      );
    await page.waitForFunction(() => "__check" in window);
    const alert = page.getByRole("main").getByRole("alert");
    await fire("error-callback");
    await expect(alert).toContainText("The security check didn't load");
    await fire("before-interactive-callback");
    await expect(alert).toHaveCount(0);
    // The check on screen shows its own errors.
    await fire("error-callback");
    await expect(alert).toHaveCount(0);
    await page.getByLabel("Email").fill(uniqueEmail("turnstile-ask"));
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(alert).toContainText("Complete the security check, then try again.");
  });

  test("the widget takes the page's theme and follows a theme switch", async ({ page }) => {
    // A stand-in for Cloudflare's script that records what each widget is rendered with.
    await page.route("**/challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.__themes = [];
          window.turnstile = {
            render(node, options) { window.__themes.push(options.theme); return String(window.__themes.length); },
            reset() {},
            remove() {},
          };`,
      }),
    );
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/sign-in");
    const themes = () =>
      page.evaluate(() => (window as unknown as { __themes?: string[] }).__themes);
    await expect.poll(themes).toEqual(["light"]);
    await page
      .getByRole("contentinfo")
      .getByRole("radiogroup", { name: "Theme" })
      .getByRole("radio", { name: "Dark" })
      .click();
    await expect.poll(themes).toEqual(["light", "dark"]);
  });

  test("the server refuses requests that carry no token", async ({ request, baseURL }) => {
    const signUp = await request.post("/api/auth/sign-up/email", {
      data: { name: "Bot", email: uniqueEmail("turnstile-bot"), password: PASSWORD },
    });
    expect(signUp.status()).toBe(400);
    expect(await signUp.json()).toMatchObject({ code: "MISSING_RESPONSE" });

    const contact = await request.post("/api/contact", {
      headers: { origin: baseURL! },
      data: { name: "Bot", email: uniqueEmail("turnstile-bot"), message: "Hello there, bot" },
    });
    expect(contact.status()).toBe(400);

    const updates = await request.post("/api/newsletter/subscribe", {
      headers: { origin: baseURL! },
      data: { email: uniqueEmail("turnstile-bot") },
    });
    expect(updates.status()).toBe(400);
  });
});

test.describe("with Turnstile on and a rejecting secret", () => {
  test.skip(mode !== "fail", "E2E_TURNSTILE=fail only");

  test("sign-up explains that the security check failed and creates no account", async ({
    page,
  }) => {
    await page.goto("/sign-up");
    await page.getByLabel("Name").fill("E2E User");
    await page.getByLabel("Email").fill(uniqueEmail("turnstile-fail"));
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await expect(page.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "The security check failed",
    );
    await expect(page).toHaveURL(/\/sign-up/);
  });

  test("the product updates form shows the same error", async ({ page }) => {
    await page.goto("/");
    const section = page.getByRole("region", { name: "Hear when something new ships" });
    await section.getByLabel("Email address").fill(uniqueEmail("turnstile-fail-updates"));
    await expect(section.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await section.getByRole("button", { name: "Subscribe" }).click();
    await expect(section.getByRole("alert")).toContainText("The security check failed");
  });

  test("the support form shows the same error", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Help and feedback" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name", { exact: true }).fill("E2E Visitor");
    await dialog.getByLabel("Email", { exact: true }).fill(uniqueEmail("turnstile-fail-contact"));
    await dialog.getByLabel("Message").fill("This should be turned away.");
    await expect(dialog.locator('[data-turnstile="ready"]')).toBeAttached({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Send message" }).click();
    await expect(dialog.getByRole("alert")).toContainText("The security check failed");
  });
});
