import { expect, test } from "@playwright/test";

// Every answer counts against one per-IP limit (5 per 10 minutes), so this file sends two.

const QUESTION = /How much would it matter to you\?/;

test("answering the pricing question sends one anonymous answer, then offers the email opt-in", async ({
  page,
}) => {
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/interest")) posts.push(request.postData() ?? "");
  });
  await page.goto("/pricing");
  const question = page.getByRole("group", { name: QUESTION });
  await expect(question).toBeVisible();

  // Skip and opening the follow-up send nothing.
  const strong = question.getByRole("button", { name: /I'd pay more for it/ });
  await strong.click();
  await expect(strong).toHaveAttribute("aria-pressed", "true");
  const reason = page.getByRole("group", { name: /What's the main reason\?/ });
  await expect(reason).toBeFocused();
  expect(posts).toHaveLength(0);

  const sent = page.waitForResponse("**/api/interest");
  await reason
    .getByRole("button", { name: "I don't want an AI company to see my receipts" })
    .click();
  expect((await sent).status()).toBe(200);
  expect(posts.map((body) => JSON.parse(body))).toEqual([
    {
      question: "on_device_v1",
      answer: "pay_or_switch",
      reason: "no_ai_provider",
      surface: "pricing",
    },
  ]);

  const thanks = page.getByText("Thanks. We haven't built this, and your answer helps us decide.");
  await expect(thanks).toBeVisible();
  await expect(thanks).toBeFocused();
  await expect(question).toHaveCount(0);

  // The opt-in is separate, unticked, and its request carries no answer.
  const optIn = page.getByRole("checkbox", { name: "Email me if you build it" });
  await expect(optIn).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Notify me" })).toHaveCount(0);
  await optIn.check();
  await expect(page.getByRole("textbox", { name: "Email address" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Notify me" })).toBeVisible();
  expect(posts).toHaveLength(1);
});

test("Skip hides the question and sends nothing", async ({ page }) => {
  let posted = false;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/interest")) posted = true;
  });
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(page.getByText("Skipped. Nothing was sent.")).toBeFocused();
  await expect(page.getByRole("group", { name: QUESTION })).toHaveCount(0);
  expect(posted).toBe(false);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the form still posts the answer and comes back to a thank-you note", async ({ page }) => {
    await page.goto("/pricing");
    const question = page.getByRole("group", { name: QUESTION });
    await expect(page.getByRole("button", { name: "Skip", exact: true })).toHaveCount(0);
    await question.getByRole("button", { name: "It doesn't matter to me" }).click();
    await expect(page).toHaveURL(/\/pricing#interest-thanks$/);
    await expect(
      page.getByText("Thanks. We haven't built this, and your answer helps us decide."),
    ).toBeVisible();
    await expect(question).toBeHidden();
  });
});
