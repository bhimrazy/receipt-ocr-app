import { expect, test, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { addScans, openPage, seedReceipts, signUp, uniqueEmail, waitForHydrated } from "./helpers";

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

  await openPage(page, `/app/receipts/${id}`);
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
  // Not on Undo, where a second Enter would take the review back.
  await expect(page.locator("#review-status")).toBeFocused();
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
  const lineWarning = page.getByText("1 × 10.00 is 10.00, not 20.00.");

  await page.goto("/app/receipts?status=needs-review");
  await expect(page.getByText("Edit Review Shop").filter({ visible: true }).first()).toBeVisible();
  await openPage(page, `/app/receipts/${id}`);
  await expect(card).toContainText("No date was found.");
  await expect(lineWarning).toBeVisible();

  // The correction leaves the date empty: saving still vouches for the receipt.
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Merchant", { exact: true }).fill("Edit Review Shop Ltd");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(card).toBeHidden();
  await expect(lineWarning).toHaveCount(0);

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

  await openPage(page, `/app/receipts/${id}`);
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

  await openPage(page, `/app/receipts/${newer}`);
  await expect(page).toHaveTitle(/^Newer Shop · /);
  await expect(page.getByText("Doesn't match the other amounts")).toBeVisible();
  await expect(page.getByText("Subtotal + tax", { exact: true })).toBeVisible();
  await expect(page.getByText("$10.80", { exact: true })).toBeVisible();
  await expect(page.getByText("$1.20", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Looks right" }).click();
  const nextLink = page.getByRole("link", { name: "Review the next receipt" });
  await expect(nextLink).toHaveClass(/(^| )bg-primary( |$)/);
  await expect(page.getByRole("button", { name: "Export CSV" })).not.toHaveClass(
    /(^| )bg-primary( |$)/,
  );
  await nextLink.click();
  await expect(page).toHaveURL(new RegExp(`/app/receipts/${older}$`));
  await expect(page).toHaveTitle(/^Older Shop · /);

  // A saved correction counts as a review too, and leads back up to the outcome.
  await page.getByRole("button", { name: "Correct details" }).click();
  const total = page.getByLabel("Total", { exact: true });
  await expect(total).toBeFocused();
  await expect(total).toHaveAccessibleDescription("Doesn't match the other amounts");
  await total.fill("10.80");
  await expect(page.getByText("Doesn't match the other amounts")).toHaveCount(0);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("All done. Nothing left for you to review.")).toBeInViewport();
  await expect(page.locator("#review-status")).toBeFocused();
  await expect(page.getByText("Doesn't match the other amounts")).toHaveCount(0);
  await page.getByRole("link", { name: "Go to Receipts" }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
});

test("a correction that still doesn't add up says so when it is saved", async ({ page }) => {
  const email = uniqueEmail("still-off");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Still Off Shop"]);
  await flagTotals([id!]);
  await openPage(page, `/app/receipts/${id}`);
  await page.getByRole("button", { name: "Correct details" }).click();
  await page.getByLabel("Total", { exact: true }).fill("42.80");
  await expect(page.getByRole("group", { name: "Save changes" })).toContainText(
    "The total doesn't match yet",
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  const toasts = page.getByRole("region", { name: "Notifications" });
  await expect(toasts.getByText("Saved and marked reviewed")).toBeVisible();
  await expect(
    toasts.getByText("The total is still $32.00 higher than the other amounts."),
  ).toBeVisible();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
});

test("line items can be edited, added and removed, and saved again without losing another change", async ({
  page,
}) => {
  const email = uniqueEmail("edit-lines");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Line Shop"]);
  await withSql(async (sql) => {
    await sql`update receipts set subtotal = null, tax = null, total = 30, review_reasons = '{totals_mismatch}'
              where id = ${id!}`;
    await sql`update receipt_items set name = 'Tea', quantity = 2, unit_price = 10, total_price = 25
              where receipt_id = ${id!}`;
    await sql`insert into receipt_items (receipt_id, name, quantity, unit_price, total_price, position)
              values (${id!}, 'Bread', 1, null, 5, 1), (${id!}, 'Smudge', 1, null, 3, 2)`;
  });
  const bar = page.getByRole("group", { name: "Save changes" });
  const save = page.getByRole("button", { name: "Save changes" });
  const amount = page.getByLabel("Amount", { exact: true });
  const line = (name: string) =>
    page.getByRole("button", { name: new RegExp(`^Line \\d+: ${name}`) });
  const edit = page.getByRole("button", { name: "Edit line items" });

  // Starts at the line whose own numbers disagree.
  await openPage(page, `/app/receipts/${id}`);
  await page.getByRole("button", { name: "Correct details" }).click();
  await expect(amount).toBeFocused();
  await expect(bar).toContainText("Lines are $3.00 more than the total");

  // It opens there whatever part of it is pressed. Another line opens on its name only for a press on the name.
  await page.keyboard.press("Escape");
  await line("Tea").getByText("2 × 10.00", { exact: true }).click();
  await expect(amount).toBeFocused();
  await page.getByRole("button", { name: "Use $20.00" }).click();
  await expect(amount).toHaveValue("20.00");
  await expect(page.getByRole("button", { name: "Next line" })).toBeFocused();
  const name = page.getByRole("textbox", { name: "Item", exact: true });
  const row = (await line("Bread").boundingBox())!;
  await line("Bread").click({ position: { x: row.width / 2, y: 20 } });
  await expect(amount).toBeFocused();
  await page.keyboard.press("Escape");
  await line("Bread").getByText("Bread").click();
  await expect(name).toBeFocused();

  // A problem shows on the closed line even when the field left last is fine, and a rename claims no other change.
  await amount.fill("abc");
  await name.click();
  await line("Smudge").click();
  await expect(line("Bread")).toHaveAccessibleName(/Amount must be a number/);
  await line("Bread").click();
  await amount.fill("5");
  await name.fill("Rye bread");
  await line("Smudge").click();
  await expect(line("Rye bread")).toHaveAccessibleName("Line 2: Rye bread, $5.00. Edited. Edit");

  const remove = page.getByRole("button", { name: "Remove", exact: true });
  await remove.click();
  await page.getByRole("button", { name: "Undo, put Smudge back" }).click();
  await expect(line("Smudge")).toBeFocused();
  await line("Smudge").click();
  await remove.click();
  await expect(page.getByText("Removed Smudge")).toBeVisible();

  // A line that can't be saved is opened, with focus on what is missing.
  await page.getByRole("button", { name: "Add line" }).click();
  await amount.fill("5");
  await expect(bar).toContainText("Totals match");
  await save.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription("Add a name, or remove this line.");
  await name.fill("Milk");
  await save.click();
  await expect(page.getByText("Reviewed by E2E User")).toBeVisible();
  await expect(save).toHaveCount(0);

  await page.reload();
  const list = page.getByRole("main").getByRole("listitem");
  await expect(list.filter({ hasText: "Tea" })).toContainText("$20.00");
  await expect(list.filter({ hasText: "Milk" })).toContainText("$5.00");
  await expect(list.filter({ hasText: "Smudge" })).toHaveCount(0);

  // Twice more, the second time from the page the first save left.
  for (const [was, now] of [
    ["Milk", "Milk 1 L"],
    ["Milk 1 L", "Oat milk"],
  ] as const) {
    await edit.click();
    await line(was).click();
    await name.fill(now);
    await save.click();
    await expect(save).toHaveCount(0);
    await expect(list.filter({ hasText: now })).toBeVisible();
  }

  // Someone else changed it meanwhile: theirs stays, and the form starts over from it.
  await edit.click();
  await line("Rye bread").click();
  await amount.fill("6");
  await withSql(
    (sql) =>
      sql`update receipts set merchant = 'Renamed Shop', updated_at = now() where id = ${id!}`,
  );
  await save.click();
  await expect(page.getByText("This receipt was changed after you opened it")).toBeVisible();
  await page.getByRole("button", { name: "Load the latest" }).click();
  await expect(page.getByLabel("Merchant", { exact: true })).toHaveValue("Renamed Shop");
  await line("Rye bread").click();
  await expect(amount).toHaveValue("5.00");
  await amount.fill("5.50");
  await save.click();
  await expect(save).toHaveCount(0);
  await page.reload();
  await expect(list.filter({ hasText: "Bread" })).toContainText("$5.50");
});

test("the edit form keeps to what it saved, and loads the latest over a page that already has it", async ({
  page,
}) => {
  const email = uniqueEmail("edit-latest");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["First Shop"]);
  const flagged = (sql: postgres.Sql) =>
    sql`update receipts set review_reasons = '{possible_duplicate}' where id = ${id!}`;
  await withSql(async (sql) => {
    await flagged(sql);
    await sql`update receipt_items set name = '' where receipt_id = ${id!}`;
  });
  const merchant = page.getByLabel("Merchant", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });
  const edit = page.getByRole("button", { name: "Edit details" });
  await openPage(page, `/app/receipts/${id}`);

  // Nothing typed during a save is taken, and the form is usable again when it fails.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(
    `**/api/receipts/${id}`,
    async (route) => {
      await answered;
      await route.fulfill({ status: 500, json: { error: "Couldn't save your changes." } });
    },
    { times: 1 },
  );
  await edit.click();
  await merchant.fill("Second Shop");
  const sent = page.waitForRequest((request) => request.method() === "PATCH");
  await merchant.press("Enter");
  // The line without a name wasn't touched, so it isn't sent and doesn't stop the rest.
  expect((await sent).postDataJSON()).toEqual({
    merchant: "Second Shop",
    version: expect.any(String),
  });
  await page.keyboard.type(" and more");
  await expect(merchant).toHaveValue("Second Shop");
  answer();
  const failed = page.getByText("Couldn't save your changes.");
  await expect(failed).toBeVisible();
  await expect(save).toBeFocused();
  await merchant.fill("Third Shop");
  await expect(failed).toHaveCount(0);

  // Edit waits for the saved receipt: the one on the page is out of date until then.
  let refresh = () => {};
  const refreshed = new Promise<void>((resolve) => (refresh = resolve));
  await page.route(`**/app/receipts/${id}**`, async (route) => {
    if (route.request().headers()["rsc"]) await refreshed;
    await route.continue();
  });
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(edit).toBeDisabled();
  refresh();
  await expect(edit).toBeEnabled();
  await page.unrouteAll({ behavior: "wait" });

  // Someone else changes it, and the page loads that under the open form.
  await withSql(flagged);
  await openPage(page, `/app/receipts/${id}`);
  await edit.click();
  await merchant.fill("Mine");
  await withSql(
    (sql) => sql`update receipts set merchant = 'Theirs', updated_at = now() where id = ${id!}`,
  );
  await page.getByRole("button", { name: "Not a duplicate" }).click();
  await expect(page.getByRole("heading", { name: "Theirs" })).toBeVisible();
  await expect(merchant).toHaveValue("Mine");
  await save.click();
  await expect(page.getByText("Loading the latest replaces what you typed here.")).toBeVisible();
  await page.getByRole("button", { name: "Load the latest" }).click();
  await expect(merchant).toHaveValue("Theirs");
  await merchant.fill("Ours");
  await save.click();
  await expect(save).toHaveCount(0);
});

test("on a phone the save bar and the keyboard leave the field and the page alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = uniqueEmail("edit-phone");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Phone Shop"]);
  const key = `e2e/${id}.png`;
  await withSql(async (sql) => {
    await sql`update receipts set image_object_key = ${key} where id = ${id!}`;
    await sql`insert into receipt_items (receipt_id, name, unit_price, total_price, position)
              values (${id!}, 'Second item', 5, 5, 1)`;
  });
  await page.route(`**/${key}*`, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="2000"><rect width="400" height="2000" fill="#eee"/></svg>',
    }),
  );
  await openPage(page, `/app/receipts/${id}`);
  await page.getByRole("button", { name: "Receipt actions" }).click();
  await page.getByRole("button", { name: "Edit details" }).click();
  // The form takes focus once the sheet has slid away; going on before that loses it later.
  await expect(page.getByLabel("Merchant", { exact: true })).toBeFocused();
  const total = page.getByLabel("Total", { exact: true });
  const bar = page.getByRole("group", { name: "Save changes" });
  const top = async (target: Locator) => (await target.boundingBox())!.y;
  const scrolled = () => page.evaluate(() => window.scrollY);

  // A refused save makes the bar taller as it scrolls to the field, which ends up clear of it.
  const amount = page.getByLabel("Amount", { exact: true });
  const lines = [1, 2].map((n) => page.getByRole("button", { name: new RegExp(`^Line ${n}: `) }));
  for (const line of lines) {
    await line.click();
    await amount.fill("abc");
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(bar).toContainText("2 lines need a fix before you can save.");
  await expect(amount).toBeFocused();
  await expect
    .poll(async () => (await top(bar)) - (await top(amount)) - 44)
    .toBeGreaterThanOrEqual(0);
  await amount.fill("10");
  await expect(bar).not.toContainText("need a fix");
  await lines[1]!.click();
  await amount.fill("5");

  // A longer message makes it taller still; the end of the form clears it.
  await total.fill("99");
  await page.route(`**/api/receipts/${id}`, (route) =>
    route.fulfill({ status: 409, json: { error: "Changed. ".repeat(20), kind: "changed" } }),
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Load the latest" })).toBeFocused();
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
  );
  const add = (await page.getByRole("button", { name: "Add line" }).boundingBox())!;
  expect(add.y + add.height).toBeLessThanOrEqual(await top(bar));

  // The keyboard opens over the field, which is brought into view. Panning behind it, as iOS does, is left alone.
  const keyboard = (offsetTop: number) =>
    page.evaluate((offset) => {
      const viewport = window.visualViewport!;
      for (const [key, value] of Object.entries({ height: 500, offsetTop: offset }))
        Object.defineProperty(viewport, key, { configurable: true, value });
      viewport.dispatchEvent(new Event(offset ? "scroll" : "resize"));
    }, offsetTop);
  await total.focus();
  await keyboard(0);
  await expect
    .poll(async () => (await top(bar)) - (await top(total)) - 44)
    .toBeGreaterThanOrEqual(0);
  await page.evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
  const at = await scrolled();
  for (const offsetTop of [60, 200, 0]) {
    await keyboard(offsetTop);
    await expect(page.locator("html")).toHaveAttribute(
      "style",
      new RegExp(`--keyboard-inset: ${344 - offsetTop}px`),
    );
  }
  expect(await scrolled()).toBe(at);

  // The photo's close button stays while the photo scrolls.
  await page.evaluate(() => {
    for (const name of ["height", "offsetTop"])
      Reflect.deleteProperty(window.visualViewport!, name);
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await page.getByRole("button", { name: "View photo" }).click();
  const photo = page.getByRole("dialog", { name: "Photo" });
  await photo.getByRole("img").evaluate((img) => img.scrollIntoView({ block: "end" }));
  await expect.poll(() => top(photo.getByRole("img"))).toBeLessThan(0);
  const close = photo.getByRole("button", { name: "Close" });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(photo).toHaveCount(0);
});

test("Not a duplicate leads on to the next receipt, or to the checks this one still has", async ({
  page,
}) => {
  const email = uniqueEmail("dup-next");
  await signUp(page, email);
  const [flagged, copy] = await seedReceipts(email, ["Next Shop", "Copy Shop"]);
  await withSql(async (sql) => {
    await sql`update receipts set review_reasons = '{no_date}', receipt_date = null where id = ${flagged!}`;
    await sql`update receipts set review_reasons = '{possible_duplicate}' where id = ${copy!}`;
  });
  const settle = page.getByRole("button", { name: "Not a duplicate" });

  await openPage(page, `/app/receipts/${copy}`);
  await settle.click();
  await expect(page.locator("#review-status")).toBeFocused();
  await expect(page.getByRole("region", { name: "Possible duplicate" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Review the next receipt" })).toHaveAttribute(
    "href",
    `/app/receipts/${flagged}`,
  );

  // This one has its own checks left, so it isn't sent away from them.
  await withSql(
    (sql) =>
      sql`update receipts set review_reasons = '{no_date,possible_duplicate}' where id = ${flagged!}`,
  );
  await page.goto(`/app/receipts/${flagged}`);
  await settle.click();
  await expect(page.getByRole("heading", { name: "Check before you use this" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Looks right" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review the next receipt" })).toHaveCount(0);
});

test("the edit form checks a field when it is left, and never drops changes without asking", async ({
  page,
}) => {
  const email = uniqueEmail("edit-guard");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Guarded Shop"]);
  await page.goto("/app/receipts");
  await openPage(page, `/app/receipts/${id}`);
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

/** After "Keep editing": nothing covers the form, focus is back on what opened the question, and the edit is kept. */
async function expectStillEditing(page: Page, id: string, focused?: Locator) {
  const total = page.getByLabel("Total", { exact: true });
  for (const role of ["alertdialog", "menu", "dialog"] as const)
    await expect(page.getByRole(role)).toHaveCount(0);
  if (focused) await expect(focused).toBeFocused();
  await expect(page).toHaveURL(new RegExp(id));
  await expect(total).toHaveValue("99");
  // A modal that has closed gives page scrolling back.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [document.documentElement, document.body].map((el) => getComputedStyle(el).overflowY),
      ),
    )
    .not.toContain("hidden");
  // A real click, which a leftover backdrop would take instead.
  await total.click();
  await expect(total).toBeFocused();
}

test("unsaved changes hold sign-out, a workspace switch, the phone's Back and a save in progress", async ({
  page,
}) => {
  const email = uniqueEmail("edit-hold");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Held Shop"]);
  const other = `e2e-${id}`;
  await withSql(async (sql) => {
    await sql`insert into organization (id, name, slug, created_at) values (${other}, 'Second Space', ${other}, now())`;
    await sql`insert into member (id, organization_id, user_id, role, created_at)
              select ${other}, ${other}, id, 'member', now() from "user" where email = ${email}`;
    // Free stops at one workspace, so only Pro is offered Create workspace.
    await sql`update "user" set plan = 'pro' where email = ${email}`;
  });
  await openPage(page, "/app/receipts");
  await page.getByRole("link", { name: "Held Shop" }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(id!));
  const total = page.getByLabel("Total", { exact: true });
  const stay = page.getByRole("button", { name: "Keep editing" });
  const asks = (name: string) => page.getByRole("alertdialog", { name });
  const stillThere = (focused?: Locator) => expectStillEditing(page, id!, focused);
  await page.getByRole("button", { name: "Edit details" }).click();
  await total.fill("99");

  const menu = page.getByRole("button", { name: "Account menu" });
  const signOut = page.getByRole("menuitem", { name: "Sign out" });
  await menu.click();
  await signOut.click();
  await expect(asks("Sign out without saving?")).toBeVisible();
  await stay.click();
  await stillThere(menu);

  // From the keyboard there is no press outside the menu that could close it.
  await menu.click();
  await signOut.click();
  await expect(stay).toBeFocused();
  await page.keyboard.press("Enter");
  await stillThere(menu);

  const switcher = page.getByRole("button", { name: /Switch workspace$/ });
  await switcher.click();
  await page.getByRole("menuitem", { name: "Second Space" }).click();
  await expect(asks("Switch workspace without saving?")).toBeVisible();
  await stay.click();
  await stillThere(switcher);

  await switcher.click();
  await page.getByRole("menuitem", { name: "Create workspace" }).click();
  const create = page.getByRole("dialog", { name: "Create a workspace" });
  await create.getByLabel("Workspace name").fill("Third Space");
  await create.getByRole("button", { name: "Create workspace" }).click();
  await expect(asks("Switch workspace without saving?")).toBeVisible();
  await stay.click();
  await stillThere(switcher);

  // The phone's account sheet.
  await page.setViewportSize({ width: 390, height: 844 });
  const account = page.getByRole("button", { name: "Account and workspace" });
  for (const [row, question] of [
    ["Sign out", "Sign out without saving?"],
    ["Second Space", "Switch workspace without saving?"],
  ] as const) {
    await account.click();
    await page.getByRole("dialog").getByRole("button", { name: row }).click();
    await expect(asks(question)).toBeVisible();
    await stay.click();
    await stillThere(account);
  }
  await page.getByRole("link", { name: "Back to Receipts" }).click();
  await expect(asks("Leave without saving?")).toBeVisible();
  await stay.click();
  await stillThere();
  await page.setViewportSize({ width: 1440, height: 900 });

  // Leaving during a save is asked about, so a save that then fails still has its form.
  let fail = () => {};
  const answered = new Promise<void>((resolve) => (fail = resolve));
  await page.route(`**/api/receipts/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await answered;
    await route.fulfill({ status: 500, json: { error: "Couldn't save your changes." } });
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("main").getByRole("link", { name: "Receipts", exact: true }).click();
  await expect(asks("Leave without saving?")).toContainText("still being saved");
  fail();
  await stay.click();
  await expect(page.getByText("Couldn't save your changes.")).toBeVisible();
  await stillThere();

  // Going on does switch.
  await page.getByRole("button", { name: /Switch workspace$/ }).click();
  await page.getByRole("menuitem", { name: "Second Space" }).click();
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(page.getByRole("button", { name: /^Workspace: Second Space/ })).toBeVisible();
});

test("unsaved changes hold a link in the phone account sheet's usage card, and staying closes the sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = uniqueEmail("edit-hold-usage");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Held Shop"]);
  // At the day's limit, where the card links the plans.
  await addScans(email, 20, "today");
  await openPage(page, `/app/receipts/${id}`);
  await page.getByRole("button", { name: "Receipt actions" }).click();
  await page.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByLabel("Merchant", { exact: true })).toBeFocused();
  const total = page.getByLabel("Total", { exact: true });
  await total.fill("99");

  const account = page.getByRole("button", { name: "Account and workspace" });
  await account.click();
  await page.getByRole("dialog").locator('a[href="/pricing"]').click();
  await expect(page.getByRole("alertdialog", { name: "Leave without saving?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expectStillEditing(page, id!, account);
});

test("unsaved changes don't hold the Upgrade link, hold the modal's own links, and staying closes the modal", async ({
  page,
}) => {
  const email = uniqueEmail("edit-hold-upgrade");
  await signUp(page, email);
  const [id] = await seedReceipts(email, ["Held Shop"]);
  // Checkout is open to a verified admin only on this stack (see upgrade.spec.ts).
  await withSql(
    (sql) => sql`update "user" set role = 'admin', email_verified = true where email = ${email}`,
  );
  await addScans(email, 20, "today");
  // Without Paddle.js the modal also links Billing's own checkout.
  await page.route("https://cdn.paddle.com/**", (route) => route.abort());
  await openPage(page, `/app/receipts/${id}`);
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Total", { exact: true }).fill("99");

  const upgrade = page.getByRole("complementary").getByRole("link", { name: /^Upgrade/ });
  const modal = page.getByRole("dialog", { name: /^Pro for / });
  for (const name of ["Open checkout on the billing page", "Compare all plans"]) {
    await upgrade.click();
    await expect(modal).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await modal.getByRole("link", { name }).click();
    await expect(page.getByRole("alertdialog", { name: "Leave without saving?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expectStillEditing(page, id!, upgrade);
  }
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
  await openPage(page, `/app/receipts/${copy}`);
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
  await openPage(page, "/app");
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

  // It comes back when the app moves on without a page load; phones don't get it on Home.
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  await page.goto(`/app/receipts/${id}`);
  await nav.getByRole("link", { name: "Spending" }).click();
  await expect(page).toHaveURL(/\/app\/spending/);
  await expect(launcher).toBeVisible();
  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(launcher).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 844 });
  await expect(launcher).toBeVisible();
});
