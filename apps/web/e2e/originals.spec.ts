import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { signUp, uniqueEmail, uploadFromReview, verifiedAdmin } from "./helpers";

test.skip(
  process.env.E2E_UPLOAD !== "1",
  "set E2E_UPLOAD=1 and OCR_PROVIDER=fixture to run the upload flow",
);

const photo = path.join(import.meta.dirname, "../../../packages/bench/fixtures/npr-lakh.png");

async function sql<T>(run: (db: postgres.Sql) => Promise<T>) {
  const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

/** Picks the photo, turns it or leaves it alone, uploads it, and returns the opened receipt's id. */
async function upload(page: Page, { turned }: { turned: boolean }) {
  await page.goto("/app");
  await page.locator('[data-ready] input[type="file"][multiple]').first().setInputFiles(photo);
  const review = page.getByRole("dialog", { name: "Review photos" });
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible({
    timeout: 15_000,
  });
  if (turned) {
    await review.getByRole("button", { name: "Crop photo" }).click();
    await review.getByRole("button", { name: "Rotate" }).click();
    await review.getByRole("button", { name: "Done" }).click();
  }
  await uploadFromReview(page);
  await expect(page).toHaveURL(/\/app\/receipts\/[0-9a-f-]{36}/, { timeout: 30_000 });
  return /receipts\/([0-9a-f-]{36})/.exec(page.url())![1]!;
}

// One test, because the setting is one row. It uses "Admin workspaces only", so specs running at
// the same time as ordinary users see no difference.
test("the original of an edited photo is kept only while the admin setting is on", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const email = uniqueEmail("originals");
  await signUp(page, email);
  await sql((db) => db`update "user" set role = 'admin' where email = ${email}`);
  await verifiedAdmin(page, email);
  const sent: string[] = [];
  page.on("request", (request) => {
    const id = /\/api\/receipts\/([^/]+)\/original$/.exec(request.url())?.[1];
    if (id) sent.push(id);
  });

  await upload(page, { turned: true });
  await page.waitForLoadState("networkidle");
  expect(sent).toEqual([]);

  try {
    await page.goto("/admin/settings");
    const section = page.getByRole("region", { name: "Original photos" });
    await expect(section.getByRole("radio", { name: "Off" })).toBeChecked();
    await section.getByRole("radio", { name: "Admin workspaces only" }).check();
    await section.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved the original photos setting")).toBeVisible();
    await page.goto("/admin/audit?type=settings");
    await expect(page.getByText("Changed original photos").first()).toBeVisible();
    await expect(page.getByText("Off → Admin workspaces only").first()).toBeVisible();

    // A server may use the old value for 30 seconds: 403 while it's off, 404 for no such receipt.
    const probe = async () =>
      (
        await page.request.post(`/api/receipts/${crypto.randomUUID()}/original`, {
          headers: { origin: baseURL! },
        })
      ).status();
    await expect.poll(probe, { timeout: 40_000 }).toBe(404);

    await upload(page, { turned: false });
    await page.waitForLoadState("networkidle");
    expect(sent).toEqual([]);

    const answered = page.waitForResponse((response) => response.url().endsWith("/original"), {
      timeout: 30_000,
    });
    const edited = await upload(page, { turned: true });
    expect((await answered).status()).toBe(201);
    expect(sent).toEqual([edited]);

    const rows = await sql(
      (db) => db`select o.receipt_id, o.object_key, o.rotation, o.filter, o.crop_source, o.seen
        from receipt_originals o join receipts r on r.id = o.receipt_id
        join "user" u on u.id = r.user_id where u.email = ${email}`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      receipt_id: edited,
      object_key: expect.stringMatching(`^originals/${edited}-`),
      rotation: 90,
      filter: "original",
      seen: true,
    });

    await page.goto("/admin/settings");
    await expect(section.getByText(/\d+ originals?,/)).toBeVisible();
  } finally {
    await sql((db) => db`delete from app_settings where key = 'originals'`);
  }
});
