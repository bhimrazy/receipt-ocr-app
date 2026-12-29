import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page, type Request } from "@playwright/test";

// Needs a build with RECEIPT_TO_CSV_PAGE=1 (CI's e2e job and scripts/test.sh set it). The off side
// is e2e/receipt-to-csv-off.spec.ts, on a build without the flag. In CI a missing flag fails
// instead of skipping, so the job can't go green without running these.
const flagOn = process.env.RECEIPT_TO_CSV_PAGE === "1";
test.skip(!flagOn && !process.env.CI, "RECEIPT_TO_CSV_PAGE=1 builds only");
test.beforeAll(() => {
  if (!flagOn) throw new Error("CI must run this spec with RECEIPT_TO_CSV_PAGE=1");
});

const SAMPLE = path.join(import.meta.dirname, "../../../packages/bench/fixtures/usd-tip.png");
// The first read downloads and compiles the runtime and the models.
const COLD = { timeout: 90_000 };

/** Every request the page makes; attach before `goto` so the document's own requests count too. */
function recordRequests(page: Page) {
  const seen: Request[] = [];
  page.on("request", (request) => seen.push(request));
  return seen;
}

/**
 * The page may fetch only these, and only with GET: its document, the framework's static files, the
 * reader's runtime and models, the sample, and the icons the document links. Analytics is off here:
 * every spec starts with a saved "Reject all" (playwright.config.ts).
 */
const ALLOWED = [
  /^\/receipt-to-csv$/,
  /^\/_next\/static\//,
  /^\/ocr\//,
  /^\/receipt-to-csv\/sample-receipt\.png$/,
  /^\/(?:favicon\.ico|icon[\w.-]*|apple-icon[\w.-]*|manifest\.webmanifest)$/,
];

/**
 * Next's `<Link>` prefetches the header's and footer's links in production (the page's sign-up
 * links have `prefetch={false}`): an RSC GET for a page this page links to, with no body. It
 * carries nothing of the receipt.
 */
const isLinkPrefetch = (request: Request, url: URL, linked: Set<string>) =>
  request.headers()["rsc"] === "1" && linked.has(url.pathname);

async function expectOnlyStaticFiles(page: Page, requests: Request[]) {
  const origin = new URL(page.url()).origin;
  const linked = new Set(
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
        .map((a) => new URL(a.href))
        .filter((url) => url.origin === location.origin)
        .map((url) => url.pathname),
    ),
  );
  const offending = requests
    .map((request) => ({ request, url: new URL(request.url()) }))
    .filter(({ url }) => url.protocol !== "blob:" && url.protocol !== "data:")
    .filter(
      ({ request, url }) =>
        request.method() !== "GET" ||
        url.origin !== origin ||
        request.postData() !== null ||
        !(ALLOWED.some((path) => path.test(url.pathname)) || isLinkPrefetch(request, url, linked)),
    )
    .map(({ request, url }) => `${request.method()} ${url.href}`);
  expect(offending).toEqual([]);
  expect(requests.some((request) => new URL(request.url()).pathname.startsWith("/ocr/"))).toBe(
    true,
  );
}

async function expectNothingStored(page: Page) {
  // The saved "Reject all" from playwright.config.ts.
  const cookies = (await page.context().cookies()).filter((c) => c.name !== "consent");
  expect(cookies).toEqual([]);
  expect(
    await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      caches: (await caches.keys()).length,
    })),
  ).toEqual({ local: 0, session: 0, databases: 0, caches: 0 });
}

test("reads the sample on the device, fills the fields and downloads a CSV with a BOM", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const requests = recordRequests(page);
  await page.goto("/receipt-to-csv");
  await expect(page.getByRole("heading", { level: 1, name: "Receipt to CSV" })).toBeVisible();

  await page.getByRole("button", { name: "Try a sample receipt" }).click();
  const heading = page.getByRole("heading", { name: "Your receipt" });
  await expect(heading).toBeVisible(COLD);
  await expect(heading).toBeFocused();
  await expect(page.getByText(/^Read in [\d.]+ s on this device/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Read \d+ lines\./ })).toHaveText(
    /Best guesses filled in for merchant, date, total and tax\./,
  );

  await expect(page.getByLabel("Merchant", { exact: true })).toHaveValue("Blue Door Bistro");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("2026-10-21");
  await expect(page.getByLabel(/^Total/)).toHaveValue("100.42");
  await expect(page.getByLabel(/^Tax/)).toHaveValue("6.82");
  await expect(
    page.getByRole("button", { name: /^From lines \d+ and \d+: TOTAL \$100\.42$/ }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Text read from the receipt" })).toContainText(
    "Blue Door Bistro",
  );

  // An edit goes into the file as typed.
  await page.getByLabel("Merchant", { exact: true }).fill("Blue Door Bistro, Café");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^receipt-blue-door-bistro-[a-z-]*\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const bytes = await readFile((await download.path())!);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.subarray(3).toString("utf8")).toBe(
    'merchant,receipt_date,currency,tax,total\n"Blue Door Bistro, Café",2026-10-21,$,6.82,100.42\n',
  );

  // The sample offers its own "Choose a photo" instead of "Read another".
  await expect(page.getByRole("button", { name: "Read another" })).toHaveCount(0);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Choose a photo", exact: true }).click(),
  ]);
  await chooser.setFiles(SAMPLE);
  await expect(heading).toBeVisible();
  await expect(page.getByLabel(/^Total/)).toHaveValue("100.42");

  // A third read, of a picked file, reuses the loaded reader.
  await page.getByRole("button", { name: "Read another" }).click();
  const [another] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /Choose a receipt photo/ }).click(),
  ]);
  await another.setFiles(SAMPLE);
  await expect(heading).toBeVisible();
  await expect(page.getByLabel(/^Total/)).toHaveValue("100.42");

  await expectOnlyStaticFiles(page, requests);
  await expectNothingStored(page);
});

test("Show boxes hides the overlay, and a field's source line highlights its box", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto("/receipt-to-csv");
  await page.getByRole("button", { name: "Try a sample receipt" }).click();
  await expect(page.getByRole("heading", { name: "Your receipt" })).toBeVisible(COLD);
  const overlay = page.locator("#rtc-photo svg");
  await expect(overlay).toBeVisible();
  await page.getByRole("button", { name: /^From lines \d+ and \d+: TOTAL/ }).focus();
  await expect(page.locator("#rtc-lines li.bg-primary\\/10")).toHaveText([/TOTAL/, /\$100\.42/]);
  await page.getByRole("switch").click();
  await expect(overlay).toHaveCount(0);
});

test("a photo that won't open says so, and a PDF is turned away before anything starts", async ({
  page,
}) => {
  await page.goto("/receipt-to-csv");
  const pickFile = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: /Choose a receipt photo/ }).click(),
    ]);
    await chooser.setFiles(file);
  };

  await pickFile({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4"),
  });
  const note = page.locator("#reader").getByRole("status").filter({ hasText: "also reads PDFs" });
  await expect(note).toHaveText(
    "This reader takes photos (JPG, PNG or WebP). A free account also reads PDFs. Start free",
  );
  await expect(note.getByRole("link", { name: "Start free" })).toHaveAttribute(
    "href",
    "/sign-up?from=receipt-to-csv",
  );

  await pickFile({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not an image"),
  });
  const title = page.getByRole("heading", { name: "Couldn't open this photo" });
  await expect(title).toBeFocused();
  await expect(page.getByText("Try a JPG or PNG.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose another photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try a sample receipt" })).toBeVisible();
});

test("a PDF picked from a result keeps the result and says why", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/receipt-to-csv");
  await page.getByRole("button", { name: "Try a sample receipt" }).click();
  const heading = page.getByRole("heading", { name: "Your receipt" });
  await expect(heading).toBeVisible(COLD);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Choose a photo", exact: true }).click(),
  ]);
  await chooser.setFiles({
    name: "a.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF"),
  });
  await expect(heading).toBeVisible();
  await expect(page.getByLabel(/^Total/)).toHaveValue("100.42");
  await expect(
    page.getByRole("paragraph").filter({ hasText: /^This reader takes photos/ }),
  ).toBeVisible();
});

test("several photos picked at once: the first is read, and the page says so", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/receipt-to-csv");
  const bytes = [...(await readFile(SAMPLE))];
  const drop = await page.evaluateHandle((data) => {
    const transfer = new DataTransfer();
    for (const name of ["a.png", "b.png"]) {
      transfer.items.add(new File([new Uint8Array(data)], name, { type: "image/png" }));
    }
    return transfer;
  }, bytes);
  await page
    .getByRole("button", { name: /Choose a receipt photo/ })
    .dispatchEvent("drop", { dataTransfer: drop });
  await expect(page.getByRole("heading", { name: "Your receipt" })).toBeVisible(COLD);
  await expect(page.getByText(/^One photo at a time here\./)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Read \d+ lines\./ })).toContainText(
    "One photo at a time here.",
  );
});

test("a sample that can't be fetched shows the download error", async ({ page }) => {
  await page.route("**/receipt-to-csv/sample-receipt.png", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("/receipt-to-csv");
  await page.getByRole("button", { name: "Try a sample receipt" }).click();
  await expect(page.getByRole("heading", { name: "Couldn't download the reader" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a reader that can't download shows the error and offers Try again", async ({ page }) => {
  await page.route("**/ocr/**/det.onnx", (route) => route.abort());
  await page.goto("/receipt-to-csv");
  await page.getByRole("button", { name: "Try a sample receipt" }).click();
  const title = page.getByRole("heading", { name: "Couldn't download the reader" });
  await expect(title).toBeVisible(COLD);
  await expect(title).toBeFocused();
  await expect(
    page.getByText("Check your connection and try again. Nothing was uploaded."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a browser that can't run the reader is told why, with the account as the way on", async ({
  page,
}) => {
  await page.addInitScript(() => {
    delete (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
  });
  await page.goto("/receipt-to-csv");
  await expect(
    page.getByRole("heading", { name: "This browser can't run the on-device reader" }),
  ).toBeVisible();
  await expect(page.getByText(/It needs a newer browser/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try a sample receipt" })).toHaveCount(0);
  const reader = page.locator("#reader");
  await expect(reader.getByRole("link", { name: "Start free" })).toHaveAttribute(
    "href",
    "/sign-up?from=receipt-to-csv",
  );
  // The rest of the page stays.
  await expect(
    page.getByRole("heading", { name: "Your photo stays on this device" }),
  ).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("the picker is two large buttons above the fold, with no sideways scroll", async ({
    page,
  }) => {
    await page.goto("/receipt-to-csv");
    const take = page.getByRole("button", { name: "Take a photo" });
    await expect(take).toBeInViewport();
    expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole("button", { name: "Choose a photo" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Choose a receipt photo/ })).toBeHidden();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
});

test("the landing hero and footer link to the page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Try it without an account" })).toHaveAttribute(
    "href",
    "/receipt-to-csv",
  );
  await expect(page.getByRole("link", { name: "See how it works" })).toHaveCount(0);
  await expect(page.locator("footer").getByRole("link", { name: "Receipt to CSV" })).toBeVisible();
});
