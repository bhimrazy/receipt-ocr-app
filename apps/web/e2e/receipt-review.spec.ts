import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { seedReceipts, signUp, uniqueEmail, waitForHydrated } from "./helpers";

test("marking a receipt reviewed replaces its checks with who reviewed it, and Undo brings them back", async ({
  page,
}) => {
  const email = uniqueEmail("review");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Review Test Shop"]);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    // As migration 0003 flags a receipt the old confidence rule did.
    await sql`update receipts set confidence = 0.6, review_reasons = '{low_confidence}' where id = ${id!}`;
  } finally {
    await sql.end();
  }

  await page.goto(`/app/receipts/${id}`);
  const card = page.getByRole("region", { name: "Check before you use this" });
  await expect(card).toContainText("Overall confidence is 60%");
  // The header's state: Needs review, then Reviewed. The card has no close button to vouch with.
  const flag = page.getByText("Needs review", { exact: true });
  const checked = page.getByText("Reviewed", { exact: true });
  await expect(flag).toBeVisible();
  await expect(checked).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Mark as reviewed" })).toHaveCount(0);

  // The page shows the review at once and saves in the background; a reload before the PATCH
  // lands aborts the save.
  const saved = () =>
    page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes(id!));
  const firstSave = saved();
  await card.getByRole("button", { name: "Looks right" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo review" })).toBeFocused();
  expect((await firstSave).ok()).toBe(true);
  await expect(checked).toBeAttached();
  await expect(flag).toHaveCount(0);

  // Saved: still reviewed after a reload, and out of Needs review.
  await page.reload();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(checked).toBeAttached();
  await page.goto("/app/receipts?status=needs-review");
  await expect(page.getByText("Review Test Shop")).toHaveCount(0);

  await page.goto(`/app/receipts/${id}`);
  const undoSave = saved();
  await page.getByRole("button", { name: "Undo review" }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Looks right" })).toBeFocused();
  await expect(flag).toBeVisible();
  await expect(checked).toHaveCount(0);
  expect((await undoSave).ok()).toBe(true);
  await page.reload();
  await expect(card).toBeVisible();

  // A save the server refuses puts the card back and says why, without offering a pointless retry.
  await page.route(`**/api/receipts/${id}`, (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 404, json: { error: "Receipt not found" } })
      : route.continue(),
  );
  await card.getByRole("button", { name: "Looks right" }).click();
  // The error toast, and the hidden role="alert" copy Base UI adds so it is read at once.
  const failure = "This receipt was deleted, or you can no longer change it";
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText(failure),
  ).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: failure })).toHaveCount(1);
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Looks right" })).toBeFocused();
  await expect(page.getByText("Reviewed by E2E User")).toHaveCount(0);
  await expect(flag).toBeVisible();
});

test("saving a correction marks the receipt reviewed and clears its line warnings, and Undo brings them back", async ({
  page,
}) => {
  const email = uniqueEmail("review-save");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Edit Review Shop"]);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update receipts set review_reasons = '{no_date}', receipt_date = null where id = ${id!}`;
    await sql`update receipt_items set quantity = 1, unit_price = 10, total_price = 20 where receipt_id = ${id!}`;
  } finally {
    await sql.end();
  }
  const card = page.getByRole("region", { name: "Check before you use this" });
  const lineWarning = page.getByText("Check this line against the photo");
  const lineNote = page.getByText("Marked lines don't add up.");

  await page.goto("/app/receipts?status=needs-review");
  await expect(page.getByText("Edit Review Shop").filter({ visible: true }).first()).toBeVisible();
  await page.goto(`/app/receipts/${id}`);
  await expect(card).toContainText("No date was found.");
  await expect(lineWarning).toBeVisible();
  await expect(lineNote).toBeVisible();

  // The correction leaves the date empty: saving still vouches for the receipt.
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Merchant", { exact: true }).fill("Edit Review Shop Ltd");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(card).toBeHidden();
  await expect(lineWarning).toHaveCount(0);
  await expect(lineNote).toHaveCount(0);

  await page.goto("/app/receipts?status=needs-review");
  await expect(page.getByText("Edit Review Shop Ltd")).toHaveCount(0);

  await page.goto(`/app/receipts/${id}`);
  await page.getByRole("button", { name: "Undo review" }).click();
  await expect(card).toContainText("No date was found.");
  await expect(lineWarning).toBeVisible();
});

test("the Details card leaves out optional fields the receipt doesn't have", async ({ page }) => {
  const email = uniqueEmail("details-empty");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Sparse Shop"]);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await sql`update receipts set subtotal = null, tax = null where id = ${id!}`;
  } finally {
    await sql.end();
  }

  await page.goto(`/app/receipts/${id}`);
  const details = page.locator("dl").first();
  for (const label of ["Merchant", "Date", "Category", "Currency"])
    await expect(details.getByText(label, { exact: true })).toBeVisible();
  for (const label of ["Subtotal", "Tax", "Tip", "Discount", "Service charge", "Bill number"])
    await expect(details.getByText(label, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Total", { exact: true })).toBeVisible();

  // The editor still offers every field.
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Tip", { exact: true }).fill("2.00");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByText("Tip", { exact: true })).toBeVisible();
});

/** Runs `write` against the test database. */
async function withSql(write: (sql: postgres.Sql) => Promise<unknown>) {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    await write(sql);
  } finally {
    await sql.end();
  }
}

const flagTotals = (ids: string[]) =>
  withSql(
    (sql) =>
      sql`update receipts set total = 12.00, review_reasons = '{totals_mismatch}' where id in ${sql(ids)}`,
  );

test("a total that doesn't match shows the sum and the difference, and a queue of receipts can be worked through", async ({
  page,
}) => {
  const email = uniqueEmail("review-queue");
  await signUp(page, email);
  const [older, newer] = await seedReceipts(email, ["Older Shop", "Newer Shop"]);
  await flagTotals([older!, newer!]);

  await page.goto(`/app/receipts/${newer}`);
  await expect(page).toHaveTitle(/^Newer Shop · /);
  await expect(page.getByText("Doesn't match the other amounts")).toBeVisible();
  await expect(page.getByText("Subtotal + tax", { exact: true })).toBeVisible();
  await expect(page.getByText("$10.80", { exact: true })).toBeVisible();
  await expect(page.getByText("$1.20", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Looks right" }).click();
  await page.getByRole("link", { name: "Review the next receipt" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/receipts/${older}$`));
  await expect(page).toHaveTitle(/^Older Shop · /);

  // A saved correction counts as a review too, and leads back up to the outcome.
  await page.getByRole("button", { name: "Correct details" }).click();
  await page.getByLabel("Total", { exact: true }).fill("10.80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Nothing left for you to review.")).toBeInViewport();
  await expect(page.locator("#review-status")).toBeFocused();
  await expect(page.getByText("Doesn't match the other amounts")).toHaveCount(0);
});

test("the edit form checks a field when it is left, and never drops changes without asking", async ({
  page,
}) => {
  const email = uniqueEmail("edit-guard");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Guarded Shop"]);
  await page.goto("/app/receipts");
  await page.goto(`/app/receipts/${id}`);
  const edit = page.getByRole("button", { name: "Edit details" });
  const merchant = page.getByLabel("Merchant", { exact: true });
  const total = page.getByLabel("Total", { exact: true });
  const tip = page.getByLabel("Tip", { exact: true });

  // Nothing changed: Escape closes at once and focus goes back to Edit.
  await edit.click();
  await expect(tip).not.toHaveAttribute("placeholder");
  await expect(merchant).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(merchant).toHaveCount(0);
  await expect(edit).toBeFocused();

  // Quiet while typing, a message once left, gone as soon as it is fixed.
  await edit.click();
  await total.fill("12.5x");
  const message = page.getByText("Total must be an amount, like 12.50.");
  await expect(message).toHaveCount(0);
  await tip.focus();
  await expect(message).toBeVisible();
  await expect(total).toHaveAttribute("aria-invalid", "true");
  await expect(total).toHaveAccessibleDescription("Total must be an amount, like 12.50.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(total).toBeFocused();
  await total.fill("12.50");
  await expect(message).toHaveCount(0);
  await expect(total).toHaveAttribute("aria-invalid", "false");

  // Escape and a link both ask while something is unsaved.
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(discard).toBeHidden();
  await expect(total).toHaveValue("12.50");
  await page.getByRole("main").getByRole("link", { name: "Receipts", exact: true }).click();
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toBeHidden();
  await expect(page).toHaveURL(new RegExp(id!));
  await expect(total).toHaveValue("12.50");

  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(total).toHaveCount(0);
  await expect(edit).toBeFocused();

  await edit.click();
  await total.fill("99");
  await page.getByRole("main").getByRole("link", { name: "Receipts", exact: true }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test("a receipt keeps its Possible duplicate notice honest after a correction", async ({
  page,
}) => {
  const email = uniqueEmail("dup-edit");
  await signUp(page, email);
  const [first, copy] = await seedReceipts(email, ["Twice Shop", "Twice Shop"]);
  await withSql(
    (sql) => sql`update receipts set review_reasons = '{possible_duplicate}' where id = ${copy!}`,
  );
  const notice = page.getByRole("region", { name: "Possible duplicate" });

  // The other receipt was corrected, not deleted.
  await withSql((sql) => sql`update receipts set total = 99.00 where id = ${first!}`);
  await page.goto(`/app/receipts/${copy}`);
  await expect(notice).toContainText("None matches this one now.");
  await expect(notice).not.toContainText("deleted");

  // Correcting this one looks again, finds nothing and drops the flag.
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Merchant", { exact: true }).fill("Once Shop");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("help stays reachable on receipt pages without the floating button", async ({ page }) => {
  const email = uniqueEmail("receipt-help");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Help Shop"]);
  const launcher = page.locator('[data-slot="support-launcher"]');
  const form = page.getByRole("dialog", { name: "Help and feedback" });

  // Opened on Home, a half-written message survives moving to a receipt and closing there.
  await page.goto("/app");
  await launcher.click();
  await form.getByRole("textbox", { name: "Message" }).fill("Half a message");
  await page.getByRole("main").getByRole("link", { name: "Help Shop" }).click();
  await expect(page).toHaveURL(new RegExp(id!));
  await expect(launcher).toBeHidden();
  await expect(form.getByRole("textbox", { name: "Message" })).toHaveValue("Half a message");
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/app/receipts", `/app/receipts/${id}`]) {
      await page.goto(path);
      await expect(launcher, path).toBeHidden();
      const account = page.getByRole("button", {
        name: width === 390 ? "Account and workspace" : "Account menu",
      });
      await waitForHydrated(account);
      await account.click();
      if (width === 390) {
        await page.getByRole("dialog").getByRole("button", { name: "Help and feedback" }).click();
      } else {
        await page.getByRole("menuitem", { name: "Help and feedback" }).click();
      }
      await expect(form, `${path} at ${width}`).toBeVisible();
      await form.getByRole("button", { name: "Close" }).click();
      await expect(form).toBeHidden();
    }
    await page
      .getByRole("button", { name: width === 390 ? "Receipt actions" : "More actions" })
      .click();
    await page.getByText("Report a problem", { exact: true }).click();
    await expect(form.getByRole("button", { name: "Problem" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }

  await page.goto("/app");
  await expect(launcher).toBeVisible();
});
