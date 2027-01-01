import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signUp, uniqueEmail, uploadFromReview, waitForHydrated } from "./helpers";

// Runs in the `mobile-camera` project (touch, 390x844 Chromium with a fake camera; the camera
// button is touch-only, see capture-desktop.spec.ts for desktop). Uploads need the
// fixture OCR provider, like upload.spec.ts.
test.skip(
  process.env.E2E_UPLOAD !== "1",
  "set E2E_UPLOAD=1 and OCR_PROVIDER=fixture to run the capture flow",
);

test.beforeEach(async ({ context }) => {
  const octet = () => Math.floor(Math.random() * 255);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });
});

const receipt = path.join(import.meta.dirname, "../../../packages/bench/fixtures/npr-lakh.png");

/**
 * Records the type and first bytes of every uploaded file in the page: Playwright can't read
 * a multipart body that holds a Blob.
 */
async function recordUploads(page: Page) {
  await page.addInitScript(() => {
    const seen: { type: string; head: number[]; hasExif: boolean }[] = [];
    (window as unknown as { uploads: typeof seen }).uploads = seen;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      const file = body instanceof FormData ? body.get("file") : null;
      if (file instanceof Blob) {
        void file.arrayBuffer().then((buf) => {
          const bytes = new Uint8Array(buf);
          const text = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
          seen.push({
            type: file.type,
            head: [...bytes.subarray(0, 3)],
            hasExif: text.includes("Exif"),
          });
        });
      }
      return send.call(this, body);
    };
  });
  return () =>
    page.evaluate(
      () =>
        (window as unknown as { uploads: { type: string; head: number[]; hasExif: boolean }[] })
          .uploads,
    );
}

/** Waits until Preview shows the real upload, at this size. */
async function uploadShown(review: Locator, size: { width: number; height: number }) {
  const preview = review.getByRole("img", { name: /^Receipt preview/ });
  await expect(preview).toHaveAttribute("data-source", "upload", { timeout: 15_000 });
  expect(
    await preview.evaluate((img: HTMLImageElement) => ({
      width: img.naturalWidth,
      height: img.naturalHeight,
    })),
  ).toEqual(size);
}

/**
 * Holds every photo decode or canvas encode in the page from now on, so a test acts while one is
 * pending. The function it returns lets them go and resolves once those held have finished.
 */
async function hold(page: Page, what: "decode" | "encode") {
  await page.evaluate((kind) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const pending: Promise<unknown>[] = [];
    let restore = () => {};
    if (kind === "decode") {
      const decode = window.createImageBitmap;
      restore = () => (window.createImageBitmap = decode);
      window.createImageBitmap = ((...args: Parameters<typeof decode>) => {
        const made = gate.then(() => decode.apply(window, args));
        pending.push(made.catch(() => {}));
        return made;
      }) as typeof decode;
    } else {
      const { toBlob } = HTMLCanvasElement.prototype;
      const { convertToBlob } = OffscreenCanvas.prototype;
      restore = () => {
        HTMLCanvasElement.prototype.toBlob = toBlob;
        OffscreenCanvas.prototype.convertToBlob = convertToBlob;
      };
      OffscreenCanvas.prototype.convertToBlob = function (options) {
        const made = gate.then(() => convertToBlob.call(this, options));
        pending.push(made.catch(() => {}));
        return made;
      };
      HTMLCanvasElement.prototype.toBlob = function (callback, ...rest) {
        pending.push(
          new Promise<void>((done) => {
            const finished = (blob: Blob | null) => {
              callback(blob);
              done();
            };
            void gate.then(() => toBlob.call(this, finished, ...rest));
          }),
        );
      };
    }
    (window as unknown as { letGo: () => Promise<number> }).letGo = async () => {
      restore();
      open();
      return (await Promise.all(pending)).length;
    };
  }, what);
  return () => page.evaluate(() => (window as unknown as { letGo: () => Promise<number> }).letGo());
}

/**
 * Opens the corners of the photo on screen from Preview, and waits for the frame to finish gliding
 * to them. A corner's label has its final place from the start, so a test that measured the corner
 * mid-glide would press where it no longer is.
 */
async function openCrop(review: Locator) {
  await review.getByRole("button", { name: /^Crop photo/ }).click();
  const corners = review.getByRole("button", { name: / corner, / });
  await expect(corners.first()).toBeVisible({ timeout: 15_000 });
  /** How far, in percent of the photo, the furthest corner is drawn from where its label says. */
  const furthest = () =>
    corners.evaluateAll((all) =>
      Math.max(
        ...all.map((corner) => {
          const [x, y] = corner
            .getAttribute("aria-label")!
            .match(/\d+(?=%)/g)!
            .map(Number);
          const { width, height } = corner.parentElement!.getBoundingClientRect();
          const { left, top } = (corner as HTMLElement).style;
          return Math.max(
            Math.abs((Number.parseFloat(left) / width) * 100 - x!),
            Math.abs((Number.parseFloat(top) / height) * 100 - y!),
          );
        }),
      ),
    );
  // The label rounds to a whole percent.
  await expect.poll(furthest).toBeLessThan(0.6);
}

test("take two photos, edit one, and upload both", async ({ page }) => {
  await signUp(page, uniqueEmail("capture"));
  const uploaded = await recordUploads(page);
  // The home-screen shortcut opens the camera straight away.
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const shutter = camera.getByRole("button", { name: "Take photo" });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  await shutter.click();
  await expect(camera.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await shutter.click();
  await expect(camera.getByRole("img", { name: "Photo 2" })).toBeVisible();
  // Only the latest shows; removing it brings back the one before.
  await expect(camera.getByRole("img", { name: "Photo 1" })).toHaveCount(0);
  await camera.getByRole("button", { name: "Remove photo 2" }).click();
  await expect(camera.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await shutter.click();
  await expect(camera.getByRole("img", { name: "Photo 2" })).toBeVisible();
  await camera.getByRole("button", { name: /Done/ }).click();
  await expect(camera).toHaveCount(0);

  const review = page.getByRole("dialog", { name: "Review photos" });
  // It opens on the receipt as it will upload; Crop is a button on it.
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible({ timeout: 15_000 });
  await expect(review.getByText("Photo 1 of 2").filter({ visible: true })).toBeVisible();
  await openCrop(review);
  await expect(review.getByRole("heading", { name: "Crop" })).toBeVisible();
  await review.getByRole("button", { name: "Rotate" }).click();
  const corner = review.getByRole("button", { name: /^Top-left corner/ });
  const before = await corner.getAttribute("aria-label");
  await corner.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(corner).not.toHaveAttribute("aria-label", before!);
  await expect(review.getByRole("button", { name: "Use whole photo" })).toBeEnabled();
  await review.getByRole("button", { name: "Done" }).click();
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible();
  await review.getByRole("button", { name: "Greyscale" }).click();
  await expect(review.getByRole("button", { name: "Greyscale" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(review.getByText(/^Upload size: /)).toBeVisible();
  // Escape in Crop goes back to Preview, not out of the sheet.
  await openCrop(review);
  await page.keyboard.press("Escape");
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible();
  // Photos switch in place; the filter is per photo.
  await review.getByRole("button", { name: "Photo 2" }).click();
  await expect(review.getByText("Photo 2 of 2").filter({ visible: true })).toBeVisible();

  await review.getByRole("button", { name: "Upload 2 receipts" }).click();
  // On screen without scrolling: above the drop zone, where the page already is.
  await expect(page.getByText("2 receipts uploaded.")).toBeInViewport({ timeout: 30_000 });
  const files = await uploaded();
  expect(files).toHaveLength(2);
  for (const file of files) {
    // Canvas output: a JPEG with no EXIF block.
    expect(file.type).toBe("image/jpeg");
    expect(file.head).toEqual([0xff, 0xd8, 0xff]);
    expect(file.hasExif).toBe(false);
  }
});

test("Done with half a batch never says the batch is full", async ({ page }) => {
  await signUp(page, uniqueEmail("half-batch"));
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const shutter = camera.getByRole("button", { name: "Take photo" });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  // Five of ten: counted once they fit, counted twice (here and in the review) they don't.
  for (let count = 1; count <= 5; count++) {
    await shutter.click();
    await expect(camera.getByRole("img", { name: `Photo ${count}` })).toBeVisible();
  }
  // The message would only be there while the review opens, so watch every change.
  await page.evaluate(() => {
    const w = window as unknown as { saidFull: boolean };
    w.saidFull = false;
    new MutationObserver(() => {
      if (document.body.textContent?.includes("receipts at a time. Upload these first"))
        w.saidFull = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await camera.getByRole("button", { name: /Done/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Review photos" }).getByRole("heading", { name: "Preview" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(camera).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { saidFull: boolean }).saidFull)).toBe(
    false,
  );
});

/** What the test below counts in the page, frame by frame. */
type Handover = {
  uncovered: number;
  cameraBlank: number;
  frames: number;
  stop: boolean;
  stalled?: number;
};

for (const motion of ["no-preference", "reduce", "stalled"] as const) {
  test(`the upload page never shows between Done and the review (${motion} motion)`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion === "reduce" ? "reduce" : "no-preference" });
    await signUp(page, uniqueEmail("handover"));
    await page.goto("/app/upload?capture=1");
    const camera = page.getByRole("dialog", { name: "Camera" });
    const shutter = camera.getByRole("button", { name: "Take photo" });
    await expect(shutter).toBeEnabled({ timeout: 15_000 });
    await shutter.click();
    await expect(camera.getByRole("img", { name: "Photo 1" })).toBeVisible();

    if (motion === "stalled") {
      // A slow phone can still be fading, or not have started, when the camera has to go. Here the
      // review's fade never moves at all.
      await page.evaluate(() => {
        new MutationObserver((_, observer) => {
          const review = document.querySelectorAll('[role="dialog"]')[1];
          if (!review) return;
          observer.disconnect();
          const fades = review.getAnimations();
          for (const fade of fades) fade.pause();
          (window as unknown as Handover).stalled = fades.length;
        }).observe(document.body, { childList: true, subtree: true });
      });
    }

    // Every frame, some full-screen sheet must be fully opaque: otherwise the page shows through.
    await page.evaluate(() => {
      const w = window as unknown as Handover;
      w.uncovered = 0;
      w.cameraBlank = 0;
      w.frames = 0;
      w.stop = false;
      const covered = () =>
        [...document.querySelectorAll('[role="dialog"]')].some((d) => {
          const rect = d.getBoundingClientRect();
          return (
            Number.parseFloat(getComputedStyle(d).opacity) >= 0.99 &&
            rect.width >= window.innerWidth &&
            rect.height >= window.innerHeight
          );
        });
      const tick = () => {
        w.frames++;
        if (!covered()) w.uncovered++;
        // The camera is stopped at Done: its last photo stands in for it, whole and drawn.
        const video = document.querySelector("video");
        if (video && !video.srcObject) {
          const last = document.querySelector<HTMLImageElement>('[data-testid="last-photo"]');
          if (!last?.complete || last.naturalWidth === 0) w.cameraBlank++;
        }
        if (!w.stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await camera.getByRole("button", { name: /Done/ }).click();
    const review = page.getByRole("dialog", { name: "Review photos" });
    await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(camera).toHaveCount(0);
    // The camera took focus away with it; it must land in the review, not on the page behind.
    await expect
      .poll(() => review.evaluate((dialog) => dialog.contains(document.activeElement)))
      .toBe(true);
    const seen = await page.evaluate(() => {
      const w = window as unknown as Handover;
      w.stop = true;
      return {
        uncovered: w.uncovered,
        cameraBlank: w.cameraBlank,
        frames: w.frames,
        stalled: w.stalled ?? 0,
      };
    });
    expect(seen.frames).toBeGreaterThan(0);
    if (motion === "stalled") expect(seen.stalled).toBeGreaterThan(0);
    expect(seen.uncovered).toBe(0);
    expect(seen.cameraBlank).toBe(0);
  });
}
test("the corner model loads in the camera and draws the outline", async ({ page }) => {
  await signUp(page, uniqueEmail("corner-model"));
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  // The classical outline may show first; the model takes over once its files are in.
  await expect(camera.locator('svg[data-detector="model"]')).toBeAttached({ timeout: 30_000 });
  // The load ended well, so the next visit loads the model again.
  expect(await page.evaluate(() => localStorage.getItem("receiptocr.corner-model"))).toBeNull();
});

test("a picked photo is reviewed, then read and opened", async ({ page }) => {
  await signUp(page, uniqueEmail("pick-review"));
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles(receipt);
  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  // The frame starts on the receipt when the corner model found it, else on the whole photo.
  await expect(review.getByRole("button", { name: /^Bottom-right corner/ })).toBeVisible();
  await review.getByRole("button", { name: "Done" }).click();
  await uploadFromReview(page);
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
});

/** A synthetic phone-photo-sized receipt (no real data), drawn in the page as a JPEG. */
async function largePhoto(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 3024;
    c.height = 4032;
    const x = c.getContext("2d")!;
    x.fillStyle = "#f7f5ef";
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#222";
    x.font = "90px monospace";
    for (let y = 200, i = 1; y < c.height - 200; y += 140, i++)
      x.fillText(`Item ${i}  ${i}.99`, 300, y);
    return c.toDataURL("image/jpeg", 0.9);
  });
  return {
    name: "large.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(data.split(",")[1]!, "base64"),
  };
}

type Sent = { size: unknown; quality: unknown; bytes: number };

/** Records each upload's size choice, encode quality and file bytes in the page. */
async function recordSizes(page: Page) {
  await page.addInitScript(() => {
    const sent: { size: unknown; quality: unknown; bytes: number }[] = [];
    (window as unknown as { sent: typeof sent }).sent = sent;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      if (body instanceof FormData) {
        const file = body.get("file");
        sent.push({
          size: body.get("size_choice"),
          quality: body.get("encode_quality"),
          bytes: file instanceof Blob ? file.size : -1,
        });
      }
      return send.call(this, body);
    };
  });
  return () => page.evaluate(() => (window as unknown as { sent: Sent[] }).sent);
}

/** "241 KB" as the app writes it. */
const kb = (bytes: number) =>
  bytes < 999.5 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

test("a large photo offers upload sizes, shows the real file and sends it", async ({ page }) => {
  await signUp(page, uniqueEmail("upload-size"));
  const sent = await recordSizes(page);
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles(await largePhoto(page));
  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  const fullImage = review.getByRole("button", { name: "Use whole photo" });
  if (await fullImage.isEnabled()) await fullImage.click();
  await review.getByRole("button", { name: "Done" }).click();

  const change = review.getByTestId("size-change");
  await expect(change).toBeVisible({ timeout: 15_000 });
  await expect(change).toHaveAttribute("aria-expanded", "false");
  await expect(change).toHaveText("Upload size: Standard");
  await change.click();
  const sizes = review.getByRole("group", { name: "Upload size" });
  await expect(sizes.getByRole("radio", { name: /^Standard/ })).toBeChecked();
  // Every option shows its real bytes once encoded in the background.
  await expect(sizes.getByRole("radio")).toHaveCount(4);
  for (const name of ["Compact", "Small", "Standard", "Sharpest"]) {
    await expect(sizes.getByRole("radio", { name: new RegExp(`^${name}`) })).toHaveAccessibleName(
      /\d+ (KB|MB)$/,
      { timeout: 20_000 },
    );
  }
  // Standard is 2 MP at the photo's shape.
  await expect(sizes.getByRole("radio", { name: /^Standard/ })).toHaveAccessibleName(
    /1225 × +1633/,
  );
  // The radios are visually hidden inside their labels, so pick by the label like a user does.
  await sizes.getByText("Compact", { exact: true }).click();
  await expect(sizes.getByRole("radio", { name: /^Compact/ })).toBeChecked();
  await expect(change).toHaveText("Upload size: Compact");
  await sizes.getByText("Small", { exact: true }).click();
  await expect(sizes.getByRole("radio", { name: /^Small/ })).toBeChecked();
  await expect(change).toHaveText("Upload size: Small");

  await review.getByRole("button", { name: "See the photo at full size" }).click();
  const full = review.getByTestId("full-size");
  const img = full.locator("img");
  await expect(img).toBeVisible({ timeout: 15_000 });
  expect(await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual(
    [866, 1155],
  );
  // An ordinary receipt opens whole, centred.
  await expect(review.getByTestId("zoom-readout")).toHaveText("Fit");
  const bar = (await review.getByTestId("full-size-bar").boundingBox())!;
  const shown = (await img.boundingBox())!;
  const area = (await full.boundingBox())!;
  expect(shown.y).toBeGreaterThanOrEqual(bar.y + bar.height - 0.5);
  expect(Math.abs(shown.x - area.x - (area.x + area.width - shown.x - shown.width))).toBeLessThan(
    2,
  );
  expect(Math.abs(shown.y - area.y - (area.y + area.height - shown.y - shown.height))).toBeLessThan(
    2,
  );
  const caption = review.getByTestId("upload-caption");
  await expect(caption).toHaveText(/^Uploads as 866 × 1155 px · \d+ KB JPEG$/);
  const captionText = (await caption.textContent()) ?? "";
  await review.getByRole("button", { name: "Done" }).click();
  await expect(review.getByRole("img", { name: /^Receipt preview/ })).toHaveAttribute(
    "data-source",
    "upload",
  );

  await review.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
  const [upload] = await sent();
  expect(upload).toMatchObject({ size: "smaller" });
  expect(["0.8", "0.72", "0.65"]).toContain(upload!.quality);
  // The caption is the file that was sent.
  expect(captionText).toContain(`· ${kb(upload!.bytes)} JPEG`);
});

/** A synthetic long, narrow receipt (no real data), 1:4. */
async function longPhoto(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 800;
    c.height = 3200;
    const x = c.getContext("2d")!;
    x.fillStyle = "#f7f5ef";
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#222";
    x.font = "32px monospace";
    for (let y = 80, i = 1; y < c.height - 80; y += 48, i++)
      x.fillText(`Item ${i}  ${i}.50`, 60, y);
    return c.toDataURL("image/jpeg", 0.9);
  });
  return {
    name: "long.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(data.split(",")[1]!, "base64"),
  };
}

test("a long receipt goes at the model's full size, with no picker", async ({ page }) => {
  await signUp(page, uniqueEmail("long-receipt"));
  const sent = await recordSizes(page);
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles(await longPhoto(page));
  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  const fullImage = review.getByRole("button", { name: "Use whole photo" });
  if (await fullImage.isEnabled()) await fullImage.click();
  await review.getByRole("button", { name: "Done" }).click();
  await uploadShown(review, { width: 644, height: 2576 });
  await expect(review.getByTestId("size-change")).toHaveCount(0);
  await expect(
    review.getByText(/Long receipt: sent at the highest size the model reads\./),
  ).toBeVisible();
  await review.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
  expect((await sent())[0]).toMatchObject({ size: "larger" });
});

/** The long synthetic receipt on the preview step, its upload encoded. */
async function longOnPreview(page: Page) {
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles(await longPhoto(page));
  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  const fullImage = review.getByRole("button", { name: "Use whole photo" });
  if (await fullImage.isEnabled()) await fullImage.click();
  await review.getByRole("button", { name: "Done" }).click();
  await uploadShown(review, { width: 644, height: 2576 });
  return review;
}

/** The image's box relative to the viewer, and the zoom it shows. */
async function placement(full: Locator) {
  const area = (await full.boundingBox())!;
  const img = (await full.locator("img").boundingBox())!;
  return {
    scale: Number(await full.getAttribute("data-scale")),
    left: img.x - area.x,
    top: img.y - area.y,
    right: area.x + area.width - (img.x + img.width),
    bottom: area.y + area.height - (img.y + img.height),
    area,
  };
}

test("the full-size view zooms, pans and resets on a phone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signUp(page, uniqueEmail("viewer-phone"));
  const review = await longOnPreview(page);
  const inspect = review.getByRole("button", { name: "See the photo at full size" });
  await inspect.click();
  const full = review.getByRole("region", { name: "Upload preview, 644 × 2576 px, long receipt" });
  await expect(full.locator("img")).toBeVisible({ timeout: 15_000 });
  await expect(full).toBeFocused();

  // Full screen, the receipt's width fitted, from the top; the photo header and panel are gone.
  await expect(review.getByRole("button", { name: "Delete this photo" })).toBeHidden();
  let at = await placement(full);
  expect(at.area.width).toBe(390);
  expect(at.scale).toBeCloseTo(390 / 644, 3);
  expect(Math.abs(at.top)).toBeLessThan(1);
  expect(Math.abs(at.left)).toBeLessThan(1);
  const caption = review.getByTestId("upload-caption");
  await expect(caption).toHaveText(/^Uploads as 644 × 2576 px · \d+ KB JPEG$/);
  expect(await caption.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(review.getByText("Double-tap or pinch to zoom.")).toBeVisible();

  const zoomOut = review.getByRole("button", { name: "Zoom out" });
  const zoomIn = review.getByRole("button", { name: "Zoom in" });
  const readout = review.getByTestId("zoom-readout");
  for (const target of [review.getByRole("button", { name: "Done" }), zoomOut, readout, zoomIn]) {
    const box = (await target.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }

  // At the long default the readout says, and does, Fit.
  await expect(readout).toHaveAccessibleName("Zoom 61%. Fit to screen");
  await readout.click();
  await expect(readout).toHaveText("Fit");

  // Keyboard: 100%, in, Fit (the floor), 100%, the bottom and back to the top; each announced.
  await full.focus();
  await page.keyboard.press("1");
  await expect(readout).toHaveText("100%");
  await page.keyboard.press("+");
  await expect(readout).toHaveText("125%");
  await expect(review.getByText("Zoom 125%", { exact: true })).toBeAttached();
  await page.keyboard.press("0");
  await expect(readout).toHaveText("Fit");
  await expect(zoomOut).toHaveAttribute("aria-disabled", "true");
  await expect(readout).toHaveAccessibleName("Fit. Zoom to 100%");
  await page.keyboard.press("1");
  await expect(readout).toHaveText("100%");
  await page.keyboard.press("End");
  expect(Math.abs((await placement(full)).bottom)).toBeLessThan(1);
  await page.keyboard.press("Home");
  expect(Math.abs((await placement(full)).top)).toBeLessThan(1);
  await page.keyboard.press("ArrowDown");
  at = await placement(full);
  expect(at.top).toBeCloseTo(-0.1 * at.area.height, 0);

  // Pinch out with two fingers: the app zooms, the page doesn't.
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    points: { x: number; y: number; id?: number }[],
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map((p, id) => ({ id, ...p })),
    });
  await page.keyboard.press("0");
  const fitted = await placement(full);
  const centre = { x: at.area.x + at.area.width / 2, y: at.area.y + at.area.height / 2 };
  await touch("touchStart", [
    { x: centre.x - 30, y: centre.y },
    { x: centre.x + 30, y: centre.y },
  ]);
  for (let step = 1; step <= 5; step++) {
    await touch("touchMove", [
      { x: centre.x - 30 - step * 20, y: centre.y },
      { x: centre.x + 30 + step * 20, y: centre.y },
    ]);
  }
  await touch("touchEnd", []);
  const pinched = await placement(full);
  expect(pinched.scale).toBeGreaterThan(fitted.scale * 2);
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  // Lifting one of three fingers restarts the pinch from the two left, so the zoom doesn't jump.
  const first = { x: centre.x - 40, y: centre.y, id: 0 };
  const second = { x: centre.x + 40, y: centre.y, id: 1 };
  const third = { x: centre.x, y: centre.y + 100, id: 2 };
  await touch("touchStart", [first, second]);
  await touch("touchStart", [first, second, third]);
  const held = (await placement(full)).scale;
  await touch("touchEnd", [first]);
  await touch("touchMove", [second, { ...third, y: third.y + 1 }]);
  // A 1 px move changes the new pair's spread by about 1%; measuring from the old pair would jump 35%.
  expect(Math.abs((await placement(full)).scale / held - 1)).toBeLessThan(0.02);
  await touch("touchEnd", []);

  // One finger drags; the edge can't come past the viewer's edge.
  await touch("touchStart", [centre]);
  await touch("touchMove", [{ x: centre.x, y: centre.y - 120 }]);
  await touch("touchEnd", []);
  const dragged = await placement(full);
  expect(dragged.top).toBeLessThan(pinched.top - 50);
  await touch("touchStart", [centre]);
  for (let step = 1; step <= 4; step++) {
    await touch("touchMove", [{ x: centre.x, y: centre.y + step * 2000 }]);
  }
  await touch("touchEnd", []);
  await expect.poll(async () => Math.abs((await placement(full)).top)).toBeLessThan(1);

  // A double-tap goes back to Fit; the readout zooms to 100% and back.
  for (let tap = 0; tap < 2; tap++) {
    await touch("touchStart", [centre]);
    await touch("touchEnd", []);
  }
  await expect(readout).toHaveText("Fit");
  await readout.click();
  await expect(readout).toHaveText("100%");
  await readout.click();
  await expect(readout).toHaveText("Fit");

  // Escape is Done, and focus goes back to the preview.
  await full.focus();
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
  await expect(inspect).toBeFocused();
  await expect(review.getByRole("button", { name: "Delete this photo" })).toBeVisible();
});

test("the full-size view on a desktop opens at 100%, centred, and zooms at the pointer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signUp(page, uniqueEmail("viewer-desktop"));
  const review = await longOnPreview(page);
  await review.getByRole("button", { name: "See the photo at full size" }).click();
  const full = review.getByTestId("full-size");
  await expect(full.locator("img")).toBeVisible({ timeout: 15_000 });

  // 644 px wide at 100%, centred across the stage, from the top; the side panel stays.
  let at = await placement(full);
  expect(at.scale).toBe(1);
  expect(Math.abs(at.left - at.right)).toBeLessThan(2);
  expect(Math.abs(at.top)).toBeLessThan(1);
  await expect(review.getByText(/^Upload size: /)).toBeVisible();

  // Zoom changes animate, unless reduced motion is asked for.
  await page.keyboard.press("+");
  await expect
    .poll(() => full.locator("img").evaluate((el) => getComputedStyle(el).transitionProperty))
    .toMatch(/transform/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("-");
  expect(await full.locator("img").evaluate((el) => getComputedStyle(el).transitionProperty)).toBe(
    "none",
  );

  // A click goes to Fit; a click at a point zooms to 100% with that point under the pointer.
  const readout = review.getByTestId("zoom-readout");
  const point = { x: at.area.x + at.area.width / 2 + 40, y: at.area.y + at.area.height / 2 + 60 };
  await page.mouse.click(point.x, point.y);
  await expect(readout).toHaveText("Fit");
  const fit = await placement(full);
  const imagePoint = (p: typeof fit) => ({
    x: (point.x - at.area.x - p.left) / p.scale,
    y: (point.y - at.area.y - p.top) / p.scale,
  });
  const before = imagePoint(fit);
  await page.mouse.click(point.x, point.y);
  await expect(readout).toHaveText("100%");
  at = await placement(full);
  // Across, 644 px still fits the stage, so it stays centred rather than following the pointer.
  expect(Math.abs(at.left - at.right)).toBeLessThan(2);
  expect(Math.abs(imagePoint(at).y - before.y)).toBeLessThanOrEqual(2);

  // A drag pans and never toggles; plain wheel pans.
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x, point.y - 150, { steps: 5 });
  await page.mouse.up();
  await expect(readout).toHaveText("100%");
  const panned = await placement(full);
  expect(panned.top).toBeCloseTo(at.top - 150, 0);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await placement(full)).top).toBeCloseTo(panned.top - 200, 0);

  // Ctrl + wheel zooms around the pointer, up to 400% and no further.
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(readout).toHaveText("400%");
  await expect(review.getByRole("button", { name: "Zoom in" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await review.getByRole("button", { name: "Done" }).click();
  await expect(full).toHaveCount(0);
});

/**
 * Runs `action` while an in-page requestAnimationFrame loop records each element's box every
 * frame, and returns the largest change per element over `ms` (Infinity if it disappeared). This
 * catches one-frame jumps that a settle-then-measure check misses.
 */
async function watchBoxes(
  page: Page,
  selectors: Record<string, string>,
  action: () => Promise<void>,
  ms = 600,
) {
  await page.evaluate((sel) => {
    type W = { boxes: Record<string, (number[] | null)[]>; watching: boolean };
    const w = window as unknown as W;
    w.boxes = {};
    w.watching = true;
    const read = () => {
      for (const [name, s] of Object.entries(sel)) {
        const el = document.querySelector(s);
        const r = el?.getBoundingClientRect();
        (w.boxes[name] ??= []).push(r ? [r.x, r.y, r.width, r.height] : null);
      }
      if (w.watching) requestAnimationFrame(read);
    };
    read();
  }, selectors);
  await action();
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const w = window as unknown as {
      boxes: Record<string, (number[] | null)[]>;
      watching: boolean;
    };
    w.watching = false;
    const out: Record<string, number> = {};
    for (const [name, list] of Object.entries(w.boxes)) {
      const first = list[0];
      out[name] = list.reduce<number>((worst, box) => {
        if (!first || !box) return first === box ? worst : Infinity;
        return Math.max(worst, ...box.map((v, i) => Math.abs(v - first[i]!)));
      }, 0);
    }
    return out;
  });
}

const steady = (moved: Record<string, number>) => {
  for (const [name, px] of Object.entries(moved)) expect(px, name).toBeLessThanOrEqual(1);
};

/** Two copies of the receipt fixture in the review sheet, with the first one's corners open. */
async function pickTwo(page: Page) {
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles([receipt, receipt]);
  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  return review;
}

test("Crop draws no dashed line, and Whole photo then Auto crop keep focus on the tool", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("auto-crop"));
  const review = await pickTwo(page);
  const dashed = review.getByTestId("stage").locator("polygon[stroke-dasharray]");
  const topLeft = review.getByRole("button", { name: /^Top-left corner/ });
  const fullImage = review.getByRole("button", { name: "Use whole photo" });
  const autoCrop = review.getByRole("button", { name: "Auto crop" });
  await expect(dashed).toHaveCount(0);

  // Whole photo is available only when the photo starts cropped; then it stays focused, unavailable.
  if (await fullImage.isEnabled()) {
    await fullImage.focus();
    await page.keyboard.press("Enter");
    await expect(topLeft).toHaveAttribute("aria-label", /0% across, 0% down/);
    await expect(fullImage).toBeFocused();
    await expect(fullImage).toHaveAttribute("aria-disabled", "true");
    await expect(review.getByTestId("status")).toHaveText("Using the whole photo.");
  }
  await expect(dashed).toHaveCount(0);

  // Auto crop is available whenever an outline was found and the crop is not on it.
  if (await autoCrop.isEnabled()) {
    await autoCrop.focus();
    await page.keyboard.press("Enter");
    await expect(topLeft).not.toHaveAttribute("aria-label", /0% across, 0% down/);
    await expect(autoCrop).toBeFocused();
    await expect(autoCrop).toHaveAttribute("aria-disabled", "true");
    await expect(review.getByTestId("status")).toHaveText("Cropped to the receipt.");
  }
  await expect(dashed).toHaveCount(0);
});

test("the preview shows the chosen filter on the cropped image, swapped without unmounting", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("preview-filter"));
  const review = await pickTwo(page);
  await review.getByRole("button", { name: "Done" }).click();
  const preview = review.getByRole("img", { name: /^Receipt preview/ });
  await expect(preview).toBeVisible({ timeout: 15_000 });
  await review.getByRole("button", { name: "Original" }).click();
  await expect(preview).toHaveAttribute("data-filter", "original");
  const original = await preview.getAttribute("src");

  // A removed preview image would be a flash: count removals while the filter changes.
  await preview.evaluate((img) => {
    const w = window as unknown as { removed: number };
    w.removed = 0;
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.removedNodes) if (n.contains(img)) w.removed++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await review.getByRole("button", { name: "B&W" }).click();
  await expect(preview).toHaveAttribute("data-filter", "bw");
  await expect.poll(() => preview.getAttribute("src")).not.toBe(original);

  // Black and white: every pixel is grey and almost all are near black or near white.
  const stats = await preview.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let extreme = 0;
    let coloured = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 12) coloured++;
      if (r < 50 || r > 205) extreme++;
    }
    const n = data.length / 4;
    return { extreme: extreme / n, coloured: coloured / n };
  });
  expect(stats.coloured).toBeLessThan(0.01);
  expect(stats.extreme).toBeGreaterThan(0.95);
  expect(await page.evaluate(() => (window as unknown as { removed: number }).removed)).toBe(0);
});

for (const viewport of [
  { width: 375, height: 667 },
  { width: 1280, height: 800 },
]) {
  test(`no action moves the stage or the controls (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signUp(page, uniqueEmail("layout"));
    const review = await pickTwo(page);
    const spots = {
      stage: review.getByTestId("stage"),
      primary: review.getByRole("button", { name: /^(Done|Upload)/ }),
      photos: review.getByRole("list", { name: "Photos to upload" }),
    };
    const rects = async (extra: Record<string, ReturnType<typeof review.locator>> = {}) => {
      const out: Record<string, string> = {};
      for (const [name, loc] of Object.entries({ ...spots, ...extra })) {
        const box = await loc.boundingBox();
        out[name] = box
          ? [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(",")
          : "none";
      }
      return out;
    };
    // Rects may differ by 1px from rounding; compare each number within 1.
    const same = (a: Record<string, string>, b: Record<string, string>) => {
      for (const key of Object.keys(a)) {
        const x = a[key]!.split(",").map(Number);
        const y = b[key]!.split(",").map(Number);
        expect(x.length, key).toBe(y.length);
        x.forEach((n, i) =>
          expect(Math.abs(n - y[i]!), `${key} ${a[key]} vs ${b[key]}`).toBeLessThanOrEqual(1),
        );
      }
    };
    const settle = () => page.waitForTimeout(400);
    const controls = { controls: review.getByTestId("controls") };

    const base = await rects(controls);
    for (const name of ["Rotate", "Rotate", "Use whole photo", "Auto crop"]) {
      const button = review.getByRole("button", { name });
      if (await button.isEnabled()) await button.click();
      await settle();
      same(base, await rects(controls));
    }
    const corner = review.getByRole("button", { name: /^Top-left corner/ });
    const box = (await corner.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 30, { steps: 4 });
    await expect(review.getByTestId("loupe")).toBeVisible();
    same(base, await rects(controls));
    await page.mouse.up();
    await expect(review.getByTestId("loupe")).toHaveCount(0);
    // An edge drag (a long side, so its handle shows), watched frame by frame.
    const edge = review.getByRole("button", { name: /^Left edge/ });
    const edgeBox = (await edge.boundingBox())!;
    steady(
      await watchBoxes(
        page,
        {
          stage: "[data-testid=stage]",
          primary: "[data-testid=primary]",
          controls: "[data-testid=controls]",
        },
        async () => {
          const x = edgeBox.x + edgeBox.width / 2;
          const y = edgeBox.y + edgeBox.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 20, y, { steps: 4 });
          await expect(review.getByTestId("loupe")).toBeVisible();
          await page.mouse.up();
        },
      ),
    );
    await expect(review.getByTestId("loupe")).toHaveCount(0);
    await review.getByRole("button", { name: "Photo 2" }).click();
    await expect(review.getByText("Photo 2 of 2").filter({ visible: true })).toBeVisible();
    await settle();
    same(base, await rects(controls));

    // Preview: every filter, then a photo switch and back to Crop.
    await review.getByRole("button", { name: "Done" }).click();
    await expect(review.getByRole("img", { name: /^Receipt preview/ })).toBeVisible({
      timeout: 15_000,
    });
    // Across the step switch, the picture, the strip and the button stay where they were.
    await settle();
    same(await rects(), base);
    const filters = {
      ...controls,
      filter: review.getByRole("group", { name: "Filter" }),
    };
    const preview = await rects(filters);
    const watched = {
      stage: "[data-testid=stage]",
      primary: "[data-testid=primary]",
      controls: "[data-testid=controls]",
      filter: "[aria-label=Filter]",
    };
    for (const name of ["Original", "Enhance", "Greyscale", "B&W", "Original"]) {
      steady(
        await watchBoxes(page, watched, () =>
          review.getByRole("button", { name, exact: true }).click(),
        ),
      );
      same(preview, await rects(filters));
    }

    // The open size picker: choosing a size or a filter moves nothing.
    const change = review.getByTestId("size-change");
    if ((await change.count()) > 0) {
      await change.click();
      const picker = review.getByRole("group", { name: "Upload size" });
      await expect(picker).toBeVisible();
      // Every segment the same size, inside the picker, its text on unwrapped lines.
      const segments = await picker.locator("label").evaluateAll((labels) =>
        labels.map((label) => {
          const r = label.getBoundingClientRect();
          const box = label.closest("fieldset")!.getBoundingClientRect();
          return {
            size: [Math.round(r.width), Math.round(r.height)],
            inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5,
            overflow: label.scrollWidth > label.clientWidth + 1,
          };
        }),
      );
      if (viewport.width < 768) {
        for (const segment of segments) {
          expect(segment.size).toEqual(segments[0]!.size);
          expect(segment).toMatchObject({ inside: true, overflow: false });
        }
      }
      const open = { ...watched, change: "[data-testid=size-change]", picker: "#upload-size" };
      for (const label of ["Compact", "Small", "Sharpest", "Standard"]) {
        const option = picker.getByText(label, { exact: true });
        if ((await option.count()) === 0) continue;
        steady(await watchBoxes(page, open, () => option.click()));
      }
      for (const name of ["Greyscale", "Original"]) {
        steady(
          await watchBoxes(page, open, () =>
            review.getByRole("button", { name, exact: true }).click(),
          ),
        );
      }
      await change.click();
      await expect(picker).toHaveCount(0);
    }
    await review.getByRole("button", { name: "Photo 1" }).click();
    await expect(review.getByText("Photo 1 of 2").filter({ visible: true })).toBeVisible();
    await settle();
    same(preview, await rects(filters));
    const stageBefore = (await spots.stage.boundingBox())!;
    await openCrop(review);
    await settle();
    const stageAfter = (await spots.stage.boundingBox())!;
    expect(stageAfter).toEqual(stageBefore);
  });
}

/** The corners step on the whole image, so every side is long enough to show its handle. */
async function wholeImage(review: Locator) {
  const fullImage = review.getByRole("button", { name: "Use whole photo" });
  if (await fullImage.isEnabled()) await fullImage.click();
  await expect(
    review.getByRole("button", { name: "Bottom-right corner, 100% across, 100% down" }),
  ).toBeVisible();
}

const centre = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

test("a side moves with the arrow keys, in perimeter order, and corners win their spot", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("crop-edge-keys"));
  const review = await pickTwo(page);
  await wholeImage(review);
  const top = review.getByRole("button", { name: /^Top edge/ });
  const topLeft = review.getByRole("button", { name: /^Top-left corner/ });
  const topRight = review.getByRole("button", { name: /^Top-right corner/ });

  // Tab follows the perimeter: a corner, then the side after it.
  await topLeft.focus();
  await page.keyboard.press("Tab");
  await expect(top).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(topRight).toBeFocused();

  const corners = [
    await topLeft.getAttribute("aria-label"),
    await topRight.getAttribute("aria-label"),
  ];
  await top.focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(top).toHaveAttribute("aria-label", "Top edge, 5% down");
  await expect(topLeft).not.toHaveAttribute("aria-label", corners[0]!);
  await expect(topRight).not.toHaveAttribute("aria-label", corners[1]!);
  // Across a top edge, Left and Right do nothing.
  await page.keyboard.press("ArrowLeft");
  await expect(top).toHaveAttribute("aria-label", "Top edge, 5% down");

  for (const name of ["Top-left", "Top-right", "Bottom-right", "Bottom-left"]) {
    const point = centre(
      (await review.getByRole("button", { name: new RegExp(`^${name} corner`) }).boundingBox())!,
    );
    const hit = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"),
      point,
    );
    expect(hit).toMatch(new RegExp(`^${name} corner`));
  }
});

test("dragging a side moves both its corners and never redraws the photo", async ({ page }) => {
  await signUp(page, uniqueEmail("crop-edge-drag"));
  await page.addInitScript(() => {
    const w = window as unknown as { photoDraws: number };
    w.photoDraws = 0;
    const draw = CanvasRenderingContext2D.prototype.drawImage as (...args: unknown[]) => void;
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: unknown[]
    ) {
      if (this.canvas.getAttribute("aria-label") === "Receipt photo") w.photoDraws++;
      return draw.apply(this, args);
    } as unknown as CanvasRenderingContext2D["drawImage"];
  });
  const review = await pickTwo(page);
  await wholeImage(review);
  const draws = () => page.evaluate(() => (window as unknown as { photoDraws: number }).photoDraws);
  await expect.poll(draws).toBeGreaterThan(0);
  const before = await draws();

  const drag = async (name: RegExp, dx: number, dy: number) => {
    const from = centre((await review.getByRole("button", { name }).boundingBox())!);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
    await expect(review.getByTestId("loupe")).toBeVisible();
    await page.mouse.up();
    await expect(review.getByTestId("loupe")).toHaveCount(0);
  };

  await drag(/^Top-left corner/, 30, 30);
  const bottomRight = review.getByRole("button", { name: /^Bottom-right corner/ });
  const bottomLeft = review.getByRole("button", { name: /^Bottom-left corner/ });
  const corners = [
    await bottomRight.getAttribute("aria-label"),
    await bottomLeft.getAttribute("aria-label"),
  ];
  await drag(/^Bottom edge/, 0, -40);
  await expect(review.getByRole("button", { name: /^Bottom edge/ })).not.toHaveAttribute(
    "aria-label",
    "Bottom edge, 100% down",
  );
  await expect(bottomRight).not.toHaveAttribute("aria-label", corners[0]!);
  await expect(bottomLeft).not.toHaveAttribute("aria-label", corners[1]!);
  expect(await draws()).toBe(before);
});

test("after a turn every corner handle sits on the photo", async ({ page }) => {
  await signUp(page, uniqueEmail("crop-rotate"));
  const review = await pickTwo(page);
  await wholeImage(review);
  const photo = review.getByRole("img", { name: "Receipt photo" });
  for (let turn = 0; turn < 2; turn++) {
    const wide = await photo.evaluate((c) => c.clientWidth > c.clientHeight);
    await review.getByRole("button", { name: "Rotate" }).click();
    await expect.poll(() => photo.evaluate((c) => c.clientWidth > c.clientHeight)).toBe(!wide);
    const box = (await photo.boundingBox())!;
    for (const name of ["Top-left", "Top-right", "Bottom-right", "Bottom-left"]) {
      const corner = review.getByRole("button", { name: new RegExp(`^${name} corner`) });
      const point = centre((await corner.boundingBox())!);
      expect(point.x, name).toBeGreaterThanOrEqual(box.x - 1);
      expect(point.x, name).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(point.y, name).toBeGreaterThanOrEqual(box.y - 1);
      expect(point.y, name).toBeLessThanOrEqual(box.y + box.height + 1);
    }
  }
});

/** A synthetic photo with nothing to crop to (no real data): paper to every edge, in one colour. */
async function edgelessPhoto(page: Page, name: string, paper: string) {
  const data = await page.evaluate((fill) => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 1600;
    const x = c.getContext("2d")!;
    x.fillStyle = fill;
    x.fillRect(0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.9);
  }, paper);
  return { name, mimeType: "image/jpeg", buffer: Buffer.from(data.split(",")[1]!, "base64") };
}

/**
 * The review sheet open on Preview with these files picked. A test that uploads them starts `from`
 * the upload page: Home replaces its upload box, and the message in it, once there is a receipt.
 */
async function pickFiles(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
  from = "/app",
): Promise<Locator> {
  await page.goto(from);
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page.locator('input[type="file"][multiple]').setInputFiles(files);
  const review = page.getByRole("dialog", { name: "Review photos" });
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible({ timeout: 15_000 });
  return review;
}

test("on a short phone every tool is in view without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await signUp(page, uniqueEmail("short-phone"));
  const large = await largePhoto(page);
  const review = await pickFiles(page, [large, { ...large, name: "two.jpg" }]);
  await openCrop(review);
  const body = review.getByTestId("panel-body");
  const scrolls = () => body.evaluate((el) => el.scrollHeight - el.clientHeight);
  const inView = async (names: (string | RegExp)[]) => {
    for (const name of names) {
      await expect(review.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    }
    expect(await scrolls()).toBeLessThanOrEqual(0);
  };
  await inView(["Rotate", "Auto crop", "Use whole photo", "Done"]);
  await review.getByRole("button", { name: "Done" }).click();
  await inView([/^Crop photo/, "Rotate photo", "Original", "B&W", "Upload 2 receipts"]);

  // The size picker opens under its button, and may push the rest down but never Upload.
  await expect(review.getByTestId("size-change")).toBeVisible({ timeout: 15_000 });
  await review.getByTestId("size-change").click();
  await expect(review.getByRole("group", { name: "Upload size" })).toBeInViewport({ ratio: 1 });
  await expect(review.getByRole("button", { name: "Upload 2 receipts" })).toBeInViewport({
    ratio: 1,
  });
  await openCrop(review);
  await inView(["Rotate", "Auto crop", "Use whole photo", "Done"]);

  // On a screen where the panel has to scroll, another photo still starts at its top.
  await review.getByRole("button", { name: "Done" }).click();
  await review.getByTestId("size-change").click();
  await page.setViewportSize({ width: 390, height: 480 });
  await expect
    .poll(() =>
      body.evaluate((el) => {
        el.scrollTo({ top: el.scrollHeight });
        return el.scrollTop;
      }),
    )
    .toBeGreaterThan(0);
  await review.getByRole("button", { name: /^Photo 2/ }).click();
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0);
});

test("a photo that wasn't cropped says so until its crop is looked at", async ({ page }) => {
  await signUp(page, uniqueEmail("not-cropped"));
  const review = await pickFiles(page, [
    await edgelessPhoto(page, "one.jpg", "#d8d2c4"),
    await edgelessPhoto(page, "two.jpg", "#c4ccd8"),
  ]);
  const row = review.getByText(
    "Not cropped. We couldn't find the edges. Crop it, or upload it as it is.",
  );
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(review.getByRole("button", { name: "Use this crop" })).toHaveCount(0);
  // The second photo is marked before anyone opens it.
  const strip = review.getByRole("list", { name: "Photos to upload" });
  for (const n of [1, 2]) {
    const item = strip.getByRole("button", { name: `Photo ${n}, not cropped` });
    await expect(item).toBeVisible({ timeout: 15_000 });
    await expect(item.getByTestId("crop-mark")).toBeVisible();
  }

  // Back keeps the flag; Done means the whole photo is meant.
  await openCrop(review);
  await review.getByRole("button", { name: "Back to preview" }).click();
  await expect(row).toBeVisible();
  await openCrop(review);
  await review.getByRole("button", { name: "Done" }).click();
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(strip.getByRole("button", { name: "Photo 1", exact: true })).toBeVisible();
  await expect(strip.getByRole("button", { name: "Photo 2, not cropped" })).toBeVisible();
  await expect(review.getByRole("button", { name: "Upload 2 receipts" })).toBeEnabled();
});

test("while an upload is being prepared, nothing in the batch can be dropped or changed", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("preparing"));
  const uploaded = await recordUploads(page);
  const large = await largePhoto(page);
  const review = await pickFiles(page, [large, { ...large, name: "two.jpg" }], "/app/upload");
  await expect(review.getByTestId("size-change")).toBeVisible({ timeout: 15_000 });
  await review.getByTestId("size-change").click();
  const letGo = await hold(page, "encode");
  // A new edit, so Upload has to encode this photo too.
  await review.getByRole("button", { name: "Greyscale" }).click();
  await review.getByRole("button", { name: "Upload 2 receipts" }).click();
  await expect(review.getByTestId("primary")).toHaveText("Preparing 1 of 2…");

  for (const name of [
    "Back without uploading",
    "Delete this photo",
    "Rotate photo",
    "Crop photo 1",
    ...["Original", "Enhance", "Greyscale", "B&W"],
  ]) {
    await expect(review.getByRole("button", { name }), name).toBeDisabled();
  }
  await expect(review.getByTestId("size-change")).toBeDisabled();
  for (const option of await review.getByRole("radio").all()) await expect(option).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(review).toBeVisible();

  await letGo();
  await expect(page.getByText("2 receipts uploaded.")).toBeVisible({ timeout: 30_000 });
  expect(await uploaded()).toHaveLength(2);
});

test("leaving the page with the browser's Back stops an upload that is being prepared", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("preparing-left"));
  const uploaded = await recordUploads(page);
  await page.goto("/app/receipts");
  const home = page
    .getByRole("link", { name: "Home", exact: true })
    .filter({ visible: true })
    .last();
  await waitForHydrated(home);
  await home.press("Enter");
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator("[data-ready]")).toBeAttached({ timeout: 15_000 });
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles([
      await edgelessPhoto(page, "one.jpg", "#d8d2c4"),
      await edgelessPhoto(page, "two.jpg", "#c4ccd8"),
    ]);
  const review = page.getByRole("dialog", { name: "Review photos" });
  const letGo = await hold(page, "encode");
  await review.getByRole("button", { name: "Greyscale" }).click({ timeout: 15_000 });
  await review.getByRole("button", { name: "Upload 2 receipts" }).click();
  await expect(review.getByTestId("primary")).toHaveText(/^Preparing/);
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/receipts$/);
  await expect(review).toHaveCount(0);
  await letGo();
  // Nothing should happen, so there is nothing to wait for.
  await page.waitForTimeout(2000);
  expect(await uploaded()).toHaveLength(0);
});

test("switching away and straight back shows and encodes the photo again", async ({ page }) => {
  await signUp(page, uniqueEmail("quick-switch"));
  const review = await pickFiles(page, [
    await edgelessPhoto(page, "one.jpg", "#d8d2c4"),
    await edgelessPhoto(page, "two.jpg", "#c4ccd8"),
  ]);
  const strip = review.getByRole("list", { name: "Photos to upload" });
  await expect(strip.locator("img")).toHaveCount(2, { timeout: 15_000 });
  await uploadShown(review, { width: 1200, height: 1600 });
  const letGo = await hold(page, "decode");
  // In the page, so photo 1 is left before its new filter is encoded and is back before photo 2 opens.
  await review.evaluate(async (dialog) => {
    const button = (label: RegExp) =>
      [...dialog.querySelectorAll("button")].find((b) =>
        label.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
      )!;
    button(/^Greyscale$/).click();
    for (const n of [2, 1]) {
      button(new RegExp(`^Photo ${n}\\b`)).click();
      while (!button(new RegExp(`^Photo ${n}\\b`)).hasAttribute("aria-current")) {
        await Promise.resolve();
      }
    }
  });
  await letGo();
  const preview = review.getByRole("img", { name: "Receipt preview, Greyscale" });
  await expect(preview).toHaveAttribute("data-source", "upload", { timeout: 15_000 });
});

test("Done in Crop before the crop is known doesn't hide that the photo isn't cropped", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("early-done"));
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  const photo = await edgelessPhoto(page, "one.jpg", "#d8d2c4");
  const letGo = await hold(page, "decode");
  await page.locator('input[type="file"][multiple]').setInputFiles(photo);
  const review = page.getByRole("dialog", { name: "Review photos" });
  await review.getByRole("button", { name: "Crop photo" }).click();
  await review.getByRole("button", { name: "Done" }).click();
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible();
  await letGo();
  await expect(review.getByRole("button", { name: "Upload", exact: true })).toBeEnabled({
    timeout: 15_000,
  });
  await expect(review.getByText(/^Not cropped\./)).toBeVisible();
});

/** The strongest colour of each picture as a whole: 0 for greyscale. */
const colours = (page: Page, urls: string[]) =>
  page.evaluate(
    (all) =>
      Promise.all(
        all.map(async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = c.height = 1;
          const x = c.getContext("2d")!;
          x.drawImage(img, 0, 0, 1, 1);
          const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
          return Math.max(r!, g!, b!) - Math.min(r!, g!, b!);
        }),
      ),
    urls,
  );

test("a filter changes only its own photo, so each picture in the strip is what uploads", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("strip-filter"));
  await page.addInitScript(() => {
    const w = window as unknown as { sent: string[] };
    w.sent = [];
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      const file = body instanceof FormData ? body.get("file") : null;
      if (file instanceof Blob) w.sent.push(URL.createObjectURL(file));
      return send.call(this, body);
    };
  });
  const photos = [
    await edgelessPhoto(page, "one.jpg", "#d8b070"),
    await edgelessPhoto(page, "two.jpg", "#d8b070"),
  ];
  const review = await pickFiles(page, photos, "/app/upload");
  const strip = review.getByRole("list", { name: "Photos to upload" });
  // The mark comes with the picture of the crop, so the picture is no longer the plain photo.
  await expect(strip.getByTestId("crop-mark")).toHaveCount(2, { timeout: 15_000 });
  const greyscale = review.getByRole("button", { name: "Greyscale" });
  await greyscale.click();
  const shown = async () =>
    colours(
      page,
      await strip.locator("img").evaluateAll((all) => all.map((i) => (i as HTMLImageElement).src)),
    );
  await expect.poll(async () => (await shown())[0]).toBeLessThan(5);
  expect((await shown())[1]).toBeGreaterThan(50);

  await review.getByRole("button", { name: "Upload 2 receipts" }).click();
  await expect(page.getByText("2 receipts uploaded.")).toBeVisible({ timeout: 30_000 });
  const sent = await colours(
    page,
    await page.evaluate(() => (window as unknown as { sent: string[] }).sent),
  );
  sent.sort((a, b) => a - b);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toBeLessThan(5);
  expect(sent[1]).toBeGreaterThan(50);

  // The next batch starts with it.
  await pickFiles(page, photos, "/app/upload");
  await expect(greyscale).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await expect(strip.getByTestId("crop-mark")).toHaveCount(2, { timeout: 15_000 });
  for (const colour of await shown()) expect(colour).toBeLessThan(5);
});

/**
 * A pale receipt on a pale table: the corner model finds it, the classical check does not agree.
 * With `atTop` it runs off the top of the photo, so the guess's top corners sit on its edge.
 */
async function paleReceipt(page: Page, { atTop = false } = {}) {
  const data = await page.evaluate((top) => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 1600;
    const x = c.getContext("2d")!;
    x.fillStyle = "#efede6";
    x.fillRect(0, 0, c.width, c.height);
    x.translate(600, 800);
    x.fillStyle = "#f1efe8";
    const start = top ? -1000 : -640;
    x.fillRect(-360, start, 720, 640 - start);
    x.fillStyle = "#222222";
    x.font = "40px monospace";
    for (let i = 0; i < (top ? 18 : 15); i++) {
      x.textAlign = "left";
      x.fillText(`Item ${i + 1}`, -310, (top ? -790 : -500) + i * 78);
      x.textAlign = "right";
      x.fillText(`${i + 1}.99`, 310, (top ? -790 : -500) + i * 78);
    }
    return c.toDataURL("image/jpeg", 0.9);
  }, atTop);
  return {
    name: "pale.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(data.split(",")[1]!, "base64"),
  };
}

/** Picks these photos once the open camera has loaded the corner model, so it answers for them. */
async function pickWithModel(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<Locator> {
  const { camera } = await openedCamera(page);
  await expect(camera.locator('svg[data-detector="model"]')).toBeAttached({ timeout: 30_000 });
  await camera.getByRole("button", { name: "Close camera" }).click();
  await expect(camera).toHaveCount(0);
  await page.locator('input[type="file"][multiple]').setInputFiles(files);
  return page.getByRole("dialog", { name: "Review photos" });
}

const NOT_SURE = "We're not sure of the edges. Use this crop, or upload the whole photo.";

test("an unsure photo uploads the same whether or not it was opened", async ({ page }) => {
  await signUp(page, uniqueEmail("unsure-upload"));
  await page.addInitScript(() => {
    const w = window as unknown as { sizes: Promise<string>[] };
    w.sizes = [];
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      const file = body instanceof FormData ? body.get("file") : null;
      if (file instanceof Blob) {
        w.sizes.push(createImageBitmap(file).then((b) => `${b.width}x${b.height} ${file.size}`));
      }
      return send.call(this, body);
    };
  });
  const pale = await paleReceipt(page);
  const review = await pickWithModel(page, [
    { name: "sure.png", mimeType: "image/png", buffer: readFileSync(receipt) },
    { ...pale, name: "opened.jpg" },
    { ...pale, name: "unopened.jpg" },
  ]);
  await review.getByRole("button", { name: /^Photo 2/ }).click();
  // Looked at until its real upload is on screen, and nothing else.
  await expect(review.getByRole("img", { name: /^Receipt preview/ })).toHaveAttribute(
    "data-source",
    "upload",
    { timeout: 15_000 },
  );
  await review.getByRole("button", { name: "Upload 3 receipts" }).click();
  await expect(page.getByText("3 receipts uploaded.")).toBeVisible({ timeout: 30_000 });
  const sizes = await page.evaluate(() =>
    Promise.all((window as unknown as { sizes: Promise<string>[] }).sizes),
  );
  expect(sizes.filter((size) => size.startsWith("1200x1600 "))).toHaveLength(2);
  expect(new Set(sizes).size).toBe(2);
});

test("an unsure photo stays whole until its crop is used, and can go back", async ({ page }) => {
  await signUp(page, uniqueEmail("unsure-crop"));
  const review = await pickWithModel(page, [
    await paleReceipt(page),
    { name: "sure.png", mimeType: "image/png", buffer: readFileSync(receipt) },
  ]);
  const strip = review.getByRole("list", { name: "Photos to upload" });
  const marked = strip.getByRole("button", { name: "Photo 1, not cropped" });
  const clean = strip.getByRole("button", { name: "Photo 1", exact: true });
  const row = review.getByText(NOT_SURE);
  const guess = review.getByTestId("guess");
  const preview = review.getByRole("img", { name: /^Receipt preview/ });
  /** Whole, with our guess drawn on it and offered. */
  const whole = async () => {
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(guess).toBeVisible({ timeout: 15_000 });
    await expect(marked.getByTestId("crop-mark")).toBeVisible();
    await uploadShown(review, { width: 1200, height: 1600 });
  };
  const cropped = async () => {
    await expect(clean).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(guess).toHaveCount(0);
    await expect
      .poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeLessThan(1000);
  };
  await whole();
  /** The top-left corner of the drawn guess, worded as the corner handle in Crop words it. */
  const drawn = await guess.evaluate((svg: SVGSVGElement) => {
    const { x, y } = svg.querySelector("polygon")!.points.getItem(0);
    const { width, height } = svg.viewBox.baseVal;
    return `${Math.round((x / width) * 100)}% across, ${Math.round((y / height) * 100)}% down`;
  });

  // One tap crops it, and one takes it back. Focus stays on the button.
  const use = review.getByRole("button", { name: "Use this crop" });
  const undo = review.getByRole("button", { name: "Undo crop" });
  await use.press("Enter");
  await cropped();
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await whole();
  await expect(use).toBeFocused();

  // Crop starts on the guess as a draft. Leaving without touching it saves nothing.
  const topLeft = review.getByRole("button", { name: /^Top-left corner/ });
  for (const leave of [
    () => review.getByRole("button", { name: "Back to preview" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await openCrop(review);
    await expect(
      review.getByText("This is our best guess. Drag a corner or side to the edge of the receipt."),
    ).toBeVisible();
    expect(drawn).not.toBe("0% across, 0% down");
    await expect(topLeft).toHaveAttribute("aria-label", new RegExp(`\\b${drawn}`));
    await leave();
    await whole();
  }
  await openCrop(review);
  await strip.getByRole("button", { name: /^Photo 2/ }).click();
  await marked.click();
  await review.getByRole("button", { name: "Back to preview" }).click();
  await whole();

  // A turn keeps it a draft; Done saves it, and so does moving a corner.
  await openCrop(review);
  await review.getByRole("button", { name: "Rotate" }).click();
  await review.getByRole("button", { name: "Back to preview" }).click();
  await uploadShown(review, { width: 1600, height: 1200 });
  await expect(guess).toBeVisible();
  await openCrop(review);
  await review.getByRole("button", { name: "Done" }).click();
  await expect(clean).toBeVisible();
  await expect(guess).toHaveCount(0);
  await undo.click();
  await expect(marked).toBeVisible();
  await openCrop(review);
  await topLeft.press("ArrowRight");
  await review.getByRole("button", { name: "Back to preview" }).click();
  await expect(clean).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("an unsure photo can be made whole by hand, and stays that way", async ({ page }) => {
  await signUp(page, uniqueEmail("unsure-by-hand"));
  const review = await pickWithModel(page, [await paleReceipt(page)]);
  await expect(review.getByText(NOT_SURE)).toBeVisible({ timeout: 15_000 });
  await openCrop(review);
  const corner = (name: string) =>
    review.getByRole("button", { name: new RegExp(`^${name} corner`) });
  const photo = (await review.getByRole("img", { name: "Receipt photo" }).boundingBox())!;
  const [right, bottom] = [photo.x + photo.width, photo.y + photo.height];
  const out = [
    ["Top-left", photo.x - 20, photo.y - 20],
    ["Top-right", right + 20, photo.y - 20],
    ["Bottom-right", right + 20, bottom + 20],
    ["Bottom-left", photo.x - 20, bottom + 20],
  ] as const;
  for (const [name, x, y] of out) {
    const box = (await corner(name).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  }
  const whole = async () => {
    for (const [name, at] of [
      ["Top-left", "0% across, 0% down"],
      ["Top-right", "100% across, 0% down"],
      ["Bottom-right", "100% across, 100% down"],
      ["Bottom-left", "0% across, 100% down"],
    ] as const) {
      await expect(corner(name)).toHaveAccessibleName(`${name} corner, ${at}`);
    }
  };
  await whole();
  await review.getByRole("button", { name: "Done" }).click();
  await uploadShown(review, { width: 1200, height: 1600 });
  await expect(review.getByText(NOT_SURE)).toHaveCount(0);
  await openCrop(review);
  await whole();
});

test("a key or a cancelled drag that moves nothing leaves an unsure photo whole", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("unsure-unmoved"));
  const review = await pickWithModel(page, [await paleReceipt(page, { atTop: true })]);
  const row = review.getByText(NOT_SURE);
  await expect(row).toBeVisible({ timeout: 15_000 });
  const corner = review.getByRole("button", { name: /^Top-left corner/ });
  const back = review.getByRole("button", { name: "Back to preview" });

  // Already on the photo's edge, so it can't move further up.
  await openCrop(review);
  await expect(corner).toHaveAccessibleName(/, 0% down$/);
  await corner.press("ArrowUp");
  await back.click();
  await expect(row).toBeVisible();
  await uploadShown(review, { width: 1200, height: 1600 });

  await openCrop(review);
  const start = (await corner.getAttribute("aria-label"))!;
  const box = (await corner.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 60, { steps: 4 });
  await expect(corner).not.toHaveAccessibleName(start);
  await page.keyboard.press("Escape");
  await expect(corner).toHaveAccessibleName(start);
  await page.mouse.up();
  await back.click();
  await expect(row).toBeVisible();
  await uploadShown(review, { width: 1200, height: 1600 });
});

test("on the smallest iPhone the message row and its button are in view", async ({ page }) => {
  // An iPhone SE in Safari with both its bars showing.
  await page.setViewportSize({ width: 375, height: 548 });
  await signUp(page, uniqueEmail("smallest-phone"));
  const review = await pickWithModel(page, [
    await paleReceipt(page),
    { ...(await paleReceipt(page)), name: "two.jpg" },
  ]);
  const body = review.getByTestId("panel-body");
  const inView = async (action: string) => {
    for (const name of [action, "Crop photo 1", "Rotate photo", "B&W", "Upload 2 receipts"]) {
      await expect(review.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    }
    expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  };
  const use = review.getByRole("button", { name: "Use this crop" });
  await expect(use).toBeVisible({ timeout: 15_000 });
  await inView("Use this crop");
  await use.click();
  await inView("Undo crop");
});

type StageWatch = { blank: number; stale: number; rough: number; stop: boolean };

/**
 * Counts, frame by frame while `action` runs, how often the stage shows no picture (`blank`), the
 * last photo's picture under the new number (`stale`) or only the small stand-in (`rough`).
 */
async function watchStage(page: Page, action: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as unknown as { stage: StageWatch };
    const stage = document.querySelector('[data-testid="stage"]')!;
    const picture = () => stage.querySelector<HTMLImageElement>("img");
    const label = () => stage.getAttribute("aria-label");
    const before = { src: picture()?.src, label: label() };
    w.stage = { blank: 0, stale: 0, rough: 0, stop: false };
    const read = () => {
      const img = picture();
      const canvas = stage.querySelector("canvas");
      const drawn = (img?.complete && img.naturalWidth > 0) || (canvas?.clientWidth ?? 0) > 0;
      if (!drawn) w.stage.blank++;
      if (img && label() !== before.label && img.src === before.src) w.stage.stale++;
      if (!canvas && img?.dataset.source === "stand-in") w.stage.rough++;
      if (!w.stage.stop) requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  });
  await action();
  await page.waitForTimeout(600);
  return page.evaluate(() => {
    const { stage } = window as unknown as { stage: StageWatch };
    stage.stop = true;
    return { blank: stage.blank, stale: stage.stale, rough: stage.rough };
  });
}

test("the stage always shows the selected photo, in Preview, in Crop and between them", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("no-blank"));
  const review = await pickFiles(page, [
    { ...(await largePhoto(page)), name: "one.jpg" },
    { name: "two.png", mimeType: "image/png", buffer: readFileSync(receipt) },
    { ...(await largePhoto(page)), name: "three.jpg" },
  ]);
  // Every photo has its small picture before the first switch.
  const strip = review.getByRole("list", { name: "Photos to upload" });
  await expect(strip.locator("img")).toHaveCount(3, { timeout: 20_000 });
  const none = { blank: 0, stale: 0 };
  const photo = (n: number) => strip.getByRole("button", { name: new RegExp(`^Photo ${n}\\b`) });
  for (const n of [2, 3, 1, 2]) {
    expect(await watchStage(page, () => photo(n).click()), `Preview, photo ${n}`).toMatchObject(
      none,
    );
  }
  expect(await watchStage(page, () => openCrop(review)), "to Crop").toMatchObject(none);
  for (const n of [3, 1]) {
    expect(await watchStage(page, () => photo(n).click()), `Crop, photo ${n}`).toMatchObject(none);
  }
  await review.getByRole("button", { name: "Rotate" }).click();
  expect(
    await watchStage(page, () => review.getByRole("button", { name: "Done" }).click()),
    "back to Preview: the crop editor stays until the new crop is drawn",
  ).toEqual({ ...none, rough: 0 });
});

test("ten photos: the strip reaches the first and the last", async ({ page }) => {
  await signUp(page, uniqueEmail("ten-photos"));
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles(Array.from({ length: 10 }, () => receipt));
  const review = page.getByRole("dialog", { name: "Review photos" });
  const strip = review.getByRole("list", { name: "Photos to upload" });
  await expect(strip.getByRole("listitem")).toHaveCount(10);
  const first = strip.getByRole("button", { name: /^Photo 1\b(?!0)/ }).first();
  await expect(first).toBeInViewport({ ratio: 1 });
  // Choosing a photo brings it into view with the next one's edge, so stepping along reaches the last.
  for (let n = 2; n <= 10; n++) {
    await strip.getByRole("button", { name: new RegExp(`^Photo ${n}\\b`) }).press("Enter");
  }
  await expect(strip.getByRole("button", { name: /^Photo 10\b/ })).toBeInViewport({ ratio: 1 });
  await expect(first).not.toBeInViewport({ ratio: 1 });
});

test("focus moves into Crop and back to its button, and Escape closes the tooltip first", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("crop-focus"));
  const review = await pickTwo(page);
  // Entered with a tap by `pickTwo`: focus is on the stage, so Tab is the first corner.
  await expect(review.getByRole("group", { name: "Crop photo 1 of 2" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: /^Top-left corner/ })).toBeFocused();

  const crop = review.getByRole("button", { name: "Crop photo 1" });
  const tooltip = page.getByText("Adjust the corners");
  await review.getByRole("button", { name: "Done" }).press("Enter");
  await expect(crop).toBeFocused();
  // Keyboard focus shows what the button does. The first Escape only closes that.
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(crop).toBeFocused();

  await crop.press("Enter");
  await expect(review.getByRole("heading", { name: "Crop" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(crop).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard 2 photos?" })).toBeVisible();
});

test.describe("with a mouse", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("Escape closes a tooltip opened by hovering, not the review", async ({ page }) => {
    await signUp(page, uniqueEmail("crop-hover"));
    const review = await pickFiles(page, [
      await edgelessPhoto(page, "one.jpg", "#d8d2c4"),
      await edgelessPhoto(page, "two.jpg", "#c4ccd8"),
    ]);
    await review.getByRole("button", { name: /^Photo 1/ }).focus();
    await review.getByRole("button", { name: "Crop photo 1" }).hover();
    const tooltip = page.getByText("Adjust the corners");
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
});

test("Retake puts the new photo straight back in the review, in the old one's place", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("retake"));
  await dimmableCamera(page);
  const { camera, shutter } = await openedCamera(page);
  await dim(page, true);
  for (const n of [1, 2]) {
    await shutter.click();
    await expect(camera.getByRole("img", { name: `Photo ${n}` })).toBeVisible();
  }
  // Every batch message the camera shows from here on, however briefly.
  await page.evaluate(() => {
    const w = window as unknown as { batchMessages: number };
    w.batchMessages = 0;
    new MutationObserver(() => {
      if (/receipts at a time/.test(document.body.textContent ?? "")) w.batchMessages++;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await camera.getByRole("button", { name: /Done/ }).click();

  const review = page.getByRole("dialog", { name: "Review photos" });
  const strip = review.getByRole("list", { name: "Photos to upload" });
  await expect(strip.locator("img")).toHaveCount(2, { timeout: 20_000 });
  // Enhance would brighten the dark photo.
  await review.getByRole("button", { name: "Original" }).click();
  await openCrop(review);
  await review.getByRole("button", { name: "Retake" }).click({ timeout: 15_000 });

  await expect(camera).toBeVisible();
  await dim(page, false);
  await expect(shutter).toHaveAttribute("aria-disabled", "false", { timeout: 15_000 });
  await shutter.click();
  // No Done: the review is back by itself, on the new photo's Preview.
  await expect(camera).toHaveCount(0, { timeout: 15_000 });
  await expect(review.getByRole("heading", { name: "Preview" })).toBeVisible();
  await expect(strip.getByRole("listitem")).toHaveCount(2);
  await expect(strip.getByRole("button", { name: /^Photo 1/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect.poll(() => shades(strip)).toEqual(["lit", "dark"]);
  await expect(review.getByRole("button", { name: "Upload 2 receipts" })).toBeEnabled();
  expect(
    await page.evaluate(() => (window as unknown as { batchMessages: number }).batchMessages),
  ).toBe(0);
});

test("closing the camera while a retake is being saved asks, and Discard keeps the old photo", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("retake-closed"));
  await dimmableCamera(page);
  const { camera, shutter } = await openedCamera(page);
  await dim(page, true);
  for (const n of [1, 2]) {
    await shutter.click();
    await expect(camera.getByRole("img", { name: `Photo ${n}` })).toBeVisible();
  }
  await camera.getByRole("button", { name: /Done/ }).click();
  const review = page.getByRole("dialog", { name: "Review photos" });
  const strip = review.getByRole("list", { name: "Photos to upload" });
  // Enhance would brighten the dark photo.
  await review.getByRole("button", { name: "Original" }).click();
  await review.getByRole("button", { name: "Retake" }).click({ timeout: 15_000 });
  await dim(page, false);
  await expect(shutter).toHaveAttribute("aria-disabled", "false", { timeout: 15_000 });
  let letGo = await hold(page, "encode");
  await shutter.click();
  const close = camera.getByRole("button", { name: "Close camera" });
  await close.click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(camera).toHaveCount(0);
  expect(await letGo()).toBeGreaterThan(0);
  // Nothing should change, so there is nothing to wait for.
  await page.waitForTimeout(500);
  await expect.poll(() => shades(strip)).toEqual(["dark", "dark"]);

  // Asked while the photo lands: the camera waits for the answer, and keeping it uses it.
  await review.getByRole("button", { name: "Retake" }).click();
  await expect(shutter).toHaveAttribute("aria-disabled", "false", { timeout: 15_000 });
  letGo = await hold(page, "encode");
  await shutter.click();
  await close.click();
  const keep = page.getByRole("button", { name: "Keep them" });
  await expect(keep).toBeVisible();
  await letGo();
  // In the camera behind the question, which stays until it is answered.
  await expect(page.getByAltText("Photo 1", { exact: true })).toBeAttached();
  await expect(keep).toBeVisible();
  await keep.click();
  await expect(camera).toHaveCount(0);
  await expect.poll(() => shades(strip)).toEqual(["lit", "dark"]);

  // No retake once Upload works from the photos it has.
  await strip.getByRole("button", { name: /^Photo 2/ }).click();
  const retake = review.getByRole("button", { name: "Retake" });
  await expect(retake).toBeEnabled({ timeout: 15_000 });
  letGo = await hold(page, "encode");
  await review.getByRole("button", { name: "Greyscale" }).click();
  await review.getByRole("button", { name: "Upload 2 receipts" }).click();
  await expect(review.getByTestId("primary")).toHaveText(/^Preparing/);
  await expect(retake).toBeDisabled();
  await letGo();
  await expect(page.getByText("2 receipts uploaded.")).toBeVisible({ timeout: 30_000 });
});

test("the viewfinder keeps its size when a photo is taken", async ({ page }) => {
  await signUp(page, uniqueEmail("viewfinder"));
  const { camera, shutter } = await openedCamera(page);
  await expect(camera.getByRole("img")).toHaveCount(0);
  steady(
    await watchBoxes(page, { video: "video", shutter: '[aria-label="Take photo"]' }, async () => {
      await shutter.click();
      await expect(camera.getByRole("img", { name: "Photo 1" })).toBeVisible();
    }),
  );
  // The flash covers the picture, not the bars beside it.
  const shape = await camera
    .locator("video")
    .evaluate((video: HTMLVideoElement) => video.videoWidth / video.videoHeight);
  const flash = async () => {
    const box = (await camera.getByTestId("shutter-flash").boundingBox())!;
    return box.width / box.height;
  };
  await expect.poll(flash).toBeCloseTo(shape, 1);
});

test("picking more than the batch limit keeps the first ones and says so", async ({ page }) => {
  await signUp(page, uniqueEmail("batch-limit"));
  await page.goto("/app");
  await expect(page.locator("[data-ready]")).toBeAttached();
  const files = Array.from({ length: 51 }, () => receipt);
  await page.locator('input[type="file"][multiple]').setInputFiles(files);
  await expect(
    page.getByText(/Added the first (\d+); \d+ left out\. Up to \1 receipts at a time\./),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Review photos" })).toBeVisible();
});

test("without getUserMedia, Take photos opens the phone's camera app", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
  });
  await signUp(page, uniqueEmail("fallback"));
  await page.goto("/app");
  const chooser = page.waitForEvent("filechooser");
  await waitForHydrated(page.getByRole("button", { name: "Take photos" }));
  await page.getByRole("button", { name: "Take photos" }).click();
  const camera = await chooser;
  // The camera input, not the plain picker that the drop zone opens.
  expect(await camera.element().getAttribute("capture")).toBe("environment");
  await camera.setFiles(receipt);
  await uploadFromReview(page);
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
});

test("when camera access is blocked, it says so and offers the camera app", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  await signUp(page, uniqueEmail("denied"));
  await page.goto("/app");
  await waitForHydrated(page.getByRole("button", { name: "Take photos" }));
  await page.getByRole("button", { name: "Take photos" }).click();
  const camera = page.getByRole("dialog", { name: "Camera" });
  await expect(camera.getByRole("alert")).toContainText("Camera access was blocked");
  const chooser = page.waitForEvent("filechooser");
  await camera.getByRole("button", { name: "Use the camera app" }).click();
  expect(await (await chooser).element().getAttribute("capture")).toBe("environment");
  await expect(camera).toHaveCount(0);
});

test("closing the camera stops it", async ({ page }) => {
  await signUp(page, uniqueEmail("camera-stop"));
  await page.goto("/app");
  await waitForHydrated(page.getByRole("button", { name: "Take photos" }));
  await page.getByRole("button", { name: "Take photos" }).click();
  const camera = page.getByRole("dialog", { name: "Camera" });
  await expect(camera.getByRole("button", { name: "Take photo" })).toBeEnabled({
    timeout: 15_000,
  });
  const live = () =>
    page.evaluate(() => {
      const video = document.querySelector("video");
      const stream = video?.srcObject as MediaStream | null | undefined;
      return stream?.getTracks().some((t) => t.readyState === "live") ?? false;
    });
  expect(await live()).toBe(true);
  // Keep a handle on the track so it can be checked after the sheet unmounts.
  await page.evaluate(() => {
    const stream = document.querySelector("video")!.srcObject as MediaStream;
    (window as unknown as { track: MediaStreamTrack }).track = stream.getVideoTracks()[0]!;
  });
  await camera.getByRole("button", { name: "Close camera" }).click();
  await expect(camera).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { track: MediaStreamTrack }).track.readyState),
  ).toBe("ended");
});

/** The camera, open and ready to take a photo. */
async function openedCamera(page: Page) {
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const shutter = camera.getByRole("button", { name: "Take photo" });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  return { camera, shutter };
}

test("an interrupted camera says so, then comes back or is reopened", async ({ page }) => {
  await signUp(page, uniqueEmail("camera-muted"));
  const { camera, shutter } = await openedCamera(page);
  const track = (event?: "mute" | "unmute") =>
    page.evaluate((type) => {
      const stream = document.querySelector("video")!.srcObject as MediaStream;
      const current = stream.getVideoTracks()[0]!;
      if (type) current.dispatchEvent(new Event(type));
      return current.id;
    }, event);
  const starting = camera.getByRole("status").filter({ hasText: "Starting the camera…" });

  const first = await track("mute");
  await expect(starting).toBeVisible();
  await expect(shutter).toBeDisabled();
  await track("unmute");
  await expect(shutter).toBeEnabled();
  await expect(starting).toHaveCount(0);
  expect(await track()).toBe(first);

  // Not back after three seconds: the camera is opened again.
  await track("mute");
  await expect(shutter).toBeDisabled();
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  expect(await track()).not.toBe(first);
});

/** What the test below records in the page. */
type ShutterProbe = {
  reads: number;
  release: () => void;
  atPhoto?: { framesSinceFlash: number; opacity?: string };
};

test("a camera that opens interrupted is complete once the picture comes back", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("opens-muted"));
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      const track = stream.getVideoTracks()[0]!;
      Object.defineProperty(track, "muted", { value: true, writable: true });
      track.getCapabilities = () => ({ torch: true }) as MediaTrackCapabilities;
      return stream;
    };
  });
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const torch = camera.getByRole("button", { name: "Torch" });
  await page.waitForFunction(() => document.querySelector("video")?.srcObject);
  await expect(camera.getByRole("button", { name: "Take photo" })).toBeDisabled();
  await expect(torch).toHaveCount(0);
  await page.evaluate(() => {
    const stream = document.querySelector("video")!.srcObject as MediaStream;
    const track = stream.getVideoTracks()[0]! as MediaStreamTrack & { muted: boolean };
    track.muted = false;
    track.dispatchEvent(new Event("unmute"));
  });
  await expect(camera.getByRole("button", { name: "Take photo" })).toBeEnabled();
  await expect(torch).toBeVisible();
});

test("the shutter answers at the tap and keeps focus while the photo is saved", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("shutter"));
  // As on a slow phone: reading the full frame holds the page, and every encode waits until
  // released. Also counts frames read for checks, and notes what was on screen at the photo.
  await page.addInitScript(() => {
    const w = window as unknown as ShutterProbe;
    w.reads = 0;
    let frames = 0;
    const count = () => {
      frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    let flashedAt = Infinity;
    document.addEventListener("DOMContentLoaded", () =>
      new MutationObserver(() => {
        const flash = document.querySelector('[data-testid="shutter-flash"]');
        if (flash?.classList.contains("opacity-60")) flashedAt = Math.min(flashedAt, frames);
      }).observe(document.body, { subtree: true, attributeFilter: ["class"] }),
    );
    const draw = CanvasRenderingContext2D.prototype.drawImage as (...args: unknown[]) => void;
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: unknown[]
    ) {
      const [source] = args;
      if (source instanceof HTMLVideoElement && this.canvas.width === source.videoWidth) {
        const flash = document.querySelector('[data-testid="shutter-flash"]')!;
        w.atPhoto = {
          framesSinceFlash: frames - flashedAt,
          opacity: getComputedStyle(flash).opacity,
        };
        const until = performance.now() + 700;
        while (performance.now() < until);
      }
      draw.apply(this, args);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;
    const read = window.createImageBitmap.bind(window) as (...args: unknown[]) => unknown;
    window.createImageBitmap = ((...args: unknown[]) => {
      if (args[0] instanceof HTMLVideoElement) w.reads++;
      return read(...args);
    }) as typeof window.createImageBitmap;
    const released = new Promise<void>((resolve) => (w.release = resolve));
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
      toBlob.call(this, (blob) => void released.then(() => done(blob)), type, quality);
    };
  });
  const { camera, shutter } = await openedCamera(page);
  const reads = () => page.evaluate(() => (window as unknown as { reads: number }).reads);
  await expect.poll(reads).toBeGreaterThan(0);

  await shutter.focus();
  await page.keyboard.press("Enter");
  const atPhoto = () =>
    page.evaluate(() => (window as unknown as ShutterProbe).atPhoto ?? { framesSinceFlash: -1 });
  await expect.poll(async () => (await atPhoto()).framesSinceFlash).not.toBe(-1);
  // One frame to paint the flash and one to know it was painted, before the page is held.
  const seen = await atPhoto();
  expect(seen.framesSinceFlash).toBeGreaterThanOrEqual(2);
  expect(seen).toHaveProperty("opacity", "0.6");
  await expect(shutter).toBeDisabled();
  await expect(shutter).toBeFocused();
  // No frames are read for the outline while the photo is being saved.
  const before = await reads();
  await page.waitForTimeout(1000);
  expect(await reads()).toBe(before);

  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  const photo = camera.getByRole("img", { name: "Photo 1" });
  await expect(photo).toBeVisible();
  // The tray shows a small copy, not the full photo.
  await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(144);
  await expect(shutter).toBeEnabled();
  await expect.poll(reads).toBeGreaterThan(before);
});

test("Done waits for the photo being taken, and Close asks before dropping it", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("done-waits"));
  // Holds every encode while `held`, as a slow phone would.
  await page.addInitScript(() => {
    const w = window as unknown as { hold: () => void; release: () => void };
    let released = Promise.resolve();
    w.hold = () => {
      released = new Promise((resolve) => (w.release = resolve));
    };
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
      toBlob.call(this, (blob) => void released.then(() => done(blob)), type, quality);
    };
  });
  const { camera, shutter } = await openedCamera(page);
  const encodes = (call: "hold" | "release") =>
    page.evaluate((name) => (window as unknown as Record<string, () => void>)[name]!(), call);
  const done = camera.getByRole("button", { name: /Done/ });

  await encodes("hold");
  await shutter.click();
  await camera.getByRole("button", { name: "Close camera" }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard this photo?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep them" }).click();
  await encodes("release");
  await expect(camera.getByText("1 photo", { exact: true })).toBeVisible();
  await expect(done).toBeEnabled();

  await encodes("hold");
  await shutter.click();
  await expect(done).toBeDisabled();
  await encodes("release");
  await expect(done).toBeEnabled();
  await done.click();
  await expect(
    page
      .getByRole("dialog", { name: "Review photos" })
      .getByRole("list", { name: "Photos to upload" })
      .getByRole("listitem"),
  ).toHaveCount(2, { timeout: 15_000 });
});

test("a tap while the camera has no picture says so and saves nothing", async ({ page }) => {
  await signUp(page, uniqueEmail("camera-black"));
  const { camera, shutter } = await openedCamera(page);
  await camera
    .locator("video")
    .evaluate((video) => Object.defineProperty(video, "readyState", { value: 1 }));
  await shutter.click();
  await expect(
    camera.getByRole("status").filter({ hasText: "Camera not ready, try again" }),
  ).toBeAttached();
  await expect(camera.getByText("0 photos")).toBeVisible();
});

test("a black frame is read again, never saved, and the photo after it opens whole", async ({
  page,
}) => {
  await signUp(page, uniqueEmail("camera-blank"));
  // The video plays, but every read comes out black until `blank` full frames are read.
  await page.addInitScript(() => {
    const w = window as unknown as { blank: number };
    w.blank = 0;
    const draw = CanvasRenderingContext2D.prototype.drawImage as (...args: unknown[]) => void;
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: unknown[]
    ) {
      const [source] = args;
      if (!(source instanceof HTMLVideoElement) || w.blank === 0) return draw.apply(this, args);
      if (this.canvas.width === source.videoWidth) w.blank--;
      this.fillStyle = "#000";
      this.fillRect(0, 0, this.canvas.width, this.canvas.height);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;
  });
  const { camera, shutter } = await openedCamera(page);
  const blank = (reads: number) =>
    page.evaluate((n) => void ((window as unknown as { blank: number }).blank = n), reads);

  await blank(3);
  await shutter.click();
  await expect(
    camera.getByRole("status").filter({ hasText: "Camera not ready, try again" }),
  ).toBeAttached();
  await expect(camera.getByText("0 photos")).toBeVisible();

  await expect(camera.locator('svg[data-detector="model"]')).toBeAttached({ timeout: 30_000 });
  await blank(2);
  await shutter.click();
  const photo = camera.getByRole("img", { name: "Photo 1" });
  await expect(photo).toBeVisible();
  // The fixture is a well-lit receipt, so the saved copy is bright.
  const brightest = async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return ctx
      .getImageData(0, 0, canvas.width, canvas.height)
      .data.reduce((max, value, i) => (i % 4 === 3 ? max : Math.max(max, value)), 0);
  };
  expect(await photo.evaluate(brightest)).toBeGreaterThan(100);

  // So is the picture that stands in for the camera's until the review is up.
  const poster = page.waitForFunction(() =>
    document.querySelector<HTMLImageElement>('[data-testid="last-photo"]')?.cloneNode(),
  );
  await camera.getByRole("button", { name: /Done/ }).click();
  expect(
    await (await poster).evaluate(brightest as (img: unknown) => Promise<number>),
  ).toBeGreaterThan(100);

  // The outline at the tap no longer counts, so even an outline both detectors agree on isn't sure.
  await expect(page.getByRole("dialog", { name: "Review photos" }).getByText(NOT_SURE)).toBeVisible(
    {
      timeout: 15_000,
    },
  );
});

test("the camera link opens once: Back from the receipt doesn't reopen it", async ({ page }) => {
  await signUp(page, uniqueEmail("capture-back"));
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const shutter = camera.getByRole("button", { name: "Take photo" });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  // The parameter is spent, so the next Scan tap is a fresh navigation.
  await expect(page).toHaveURL(/\/app\/upload$/);
  await shutter.click();
  await camera.getByRole("button", { name: /Done/ }).click();
  await uploadFromReview(page);
  await expect(page).toHaveURL(/\/app\/receipts\//, { timeout: 30_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/upload$/);
  await expect(page.getByRole("heading", { name: "Add receipts" })).toBeVisible();
  await expect(camera).toHaveCount(0);
});

/** Picks `count` copies of the receipt and sends them from review, as one queued batch. */
async function readBatch(page: Page, count: number) {
  // Files set before hydration land on an input with no change handler and are lost.
  await expect(page.locator("[data-ready]")).toBeAttached();
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles(Array.from({ length: count }, () => receipt));
  const review = page.getByRole("dialog", { name: "Review photos" });
  await expect(review).toBeVisible();
  await review.getByRole("button", { name: `Upload ${count} receipts` }).click();
}

const accepted = (n: number) => ({
  status: 201,
  contentType: "application/json",
  body: JSON.stringify({ receiptId: `00000000-0000-4000-8000-00000000000${n}` }),
});

test("a failed upload shows Retry, and the retry goes through", async ({ page }) => {
  await signUp(page, uniqueEmail("batch-retry"));
  let calls = 0;
  await page.route("**/api/receipts", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls++;
    return calls === 1
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Something went wrong on our side." }),
        })
      : route.fulfill(accepted(calls));
  });
  await page.goto("/app");
  await readBatch(page, 2);
  const list = page.getByRole("list", { name: "Receipts to scan" });
  await expect(list.getByText("Something went wrong on our side.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("1 receipt uploaded.")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("1 receipt uploaded.")).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect.poll(() => calls).toBe(3);
});

test("a per-minute 429 pauses the batch, then it carries on by itself", async ({ page }) => {
  await signUp(page, uniqueEmail("batch-pause"));
  let calls = 0;
  await page.route("**/api/receipts", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls++;
    return calls === 1
      ? route.fulfill({
          status: 429,
          headers: { "Retry-After": "3" },
          contentType: "application/json",
          body: JSON.stringify({ error: "Too many uploads this minute." }),
        })
      : route.fulfill(accepted(calls));
  });
  await page.goto("/app");
  await readBatch(page, 3);
  await expect(page.getByText(/Paused for your plan's per-minute limit/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("3 receipts uploaded.")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => calls).toBe(4);
});

test("a daily 429 stops the batch and keeps the rest", async ({ page }) => {
  await signUp(page, uniqueEmail("batch-stop"));
  let calls = 0;
  await page.route("**/api/receipts", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls++;
    return route.fulfill({
      status: 429,
      headers: { "Retry-After": "36000" },
      contentType: "application/json",
      body: JSON.stringify({ error: "You've reached today's limit." }),
    });
  });
  await page.goto("/app");
  await readBatch(page, 3);
  await expect(
    page.getByRole("alert").filter({ hasText: "The rest are still here" }),
  ).toContainText("You've reached today's limit.", { timeout: 30_000 });
  const list = page.getByRole("list", { name: "Receipts to scan" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  // Two were in flight when the limit came back; the third was never sent.
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByRole("button", { name: "Scan 3 receipts" })).toBeEnabled();
});

/** A synthetic underexposed receipt (no real data), drawn in the page: its paper reads as dark. */
async function darkPhoto(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 1600;
    const x = c.getContext("2d")!;
    x.fillStyle = "#3a3833";
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#141414";
    x.font = "44px monospace";
    for (let y = 120, i = 1; y < c.height - 100; y += 70, i++)
      x.fillText(`Item ${i}  ${i}.99`, 160, y);
    return c.toDataURL("image/jpeg", 0.9);
  });
  return {
    name: "dark.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(data.split(",")[1]!, "base64"),
  };
}

for (const viewport of [
  { width: 375, height: 667 },
  { width: 1280, height: 800 },
]) {
  test(`a dark picked photo warns without moving anything (${viewport.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await signUp(page, uniqueEmail("photo-check"));
    await page.goto("/app");
    await expect(page.locator("[data-ready]")).toBeAttached();
    // The first photo is fine, so the layout is measured before any warning exists.
    await page
      .locator('input[type="file"][multiple]')
      .setInputFiles([
        { name: "clean.png", mimeType: "image/png", buffer: readFileSync(receipt) },
        await darkPhoto(page),
      ]);
    const review = page.getByRole("dialog", { name: "Review photos" });
    await openCrop(review);
    const warning = review.getByTestId("photo-check");
    const hint = review.getByTestId("hint");
    await expect(warning).toHaveCount(0);

    const spots = {
      stage: review.getByTestId("stage"),
      primary: review.getByTestId("primary"),
      photos: review.getByRole("list", { name: "Photos to upload" }),
    };
    const rects = async () => {
      const out: Record<string, number[]> = {};
      for (const [name, loc] of Object.entries(spots)) {
        const box = await loc.boundingBox();
        out[name] = box ? [box.x, box.y, box.width, box.height] : [];
      }
      return out;
    };
    const same = (a: Record<string, number[]>, b: Record<string, number[]>, when: string) => {
      for (const key of Object.keys(a)) {
        expect(b[key]!.length, `${when}: ${key}`).toBe(4);
        a[key]!.forEach((n, i) =>
          expect(
            Math.abs(n - b[key]![i]!),
            `${when}: ${key} ${a[key]} vs ${b[key]}`,
          ).toBeLessThanOrEqual(1),
        );
      }
    };
    const base = await rects();

    // The strip marks the dark photo before it is opened (checked in the background).
    const dark = review.getByRole("button", { name: /^Photo 2,.*may be hard to read$/ });
    await expect(dark).toBeVisible({ timeout: 15_000 });
    await expect(review.getByRole("button", { name: /^Photo 1.*hard to read/ })).toHaveCount(0);

    // The badge sits inside the strip's box, so the scrolling strip doesn't clip it.
    const list = (await spots.photos.boundingBox())!;
    const badge = (await dark.getByTestId("check-mark").boundingBox())!;
    expect(badge.y).toBeGreaterThanOrEqual(list.y - 0.5);
    expect(badge.x + badge.width).toBeLessThanOrEqual(list.x + list.width + 0.5);
    expect(badge.y + badge.height).toBeLessThanOrEqual(list.y + list.height + 0.5);

    await dark.click();
    await expect(warning).toBeVisible({ timeout: 15_000 });
    // A picked file can't be retaken, so the copy states the risk and asks for nothing.
    await expect(warning).toHaveText("Photo looks dark, so some text may not be read.");
    await expect(review.getByRole("button", { name: "Retake" })).toHaveCount(0);
    await expect(review.locator("[aria-live=polite].sr-only").last()).toHaveText(
      "Photo 2: Photo looks dark, so some text may not be read.",
    );
    // In Crop: the warning and the shortened crop hint show together.
    await expect(hint.getByText(/corner or side/)).toBeVisible();
    await page.waitForTimeout(400);
    same(base, await rects(), "warning shown");

    // Dragging a corner never hides the warning: the last check stays until a new one lands.
    const corner = review.getByRole("button", { name: /^Top-left corner/ });
    const box = (await corner.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 4; step++) {
      await page.mouse.move(x + step * 8, y + step * 8);
      await expect(warning).toBeVisible();
      same(base, await rects(), "during drag");
    }
    await page.mouse.up();
    await expect(warning).toBeVisible();

    await review.getByRole("button", { name: "Rotate" }).click();
    await page.waitForTimeout(400);
    await expect(warning).toBeVisible();
    same(base, await rects(), "after rotate");

    // Preview: the warning stays, Upload stays enabled, nothing moves.
    await review.getByRole("button", { name: "Done" }).click();
    await expect(review.getByRole("img", { name: /^Receipt preview/ })).toBeVisible({
      timeout: 15_000,
    });
    await expect(warning).toHaveText("Photo looks dark, so some text may not be read.");
    await page.waitForTimeout(400);
    same(base, await rects(), "preview step");
    await expect(review.getByRole("button", { name: "Upload 2 receipts" })).toBeEnabled();

    // Back on the clean photo there is no warning and the layout is unchanged.
    await review.getByRole("button", { name: /^Photo 1/ }).click();
    await expect(warning).toHaveCount(0);
    await page.waitForTimeout(400);
    same(base, await rects(), "warning gone");
  });
}

/** A fake camera that shows a lit receipt, or a dark one after `dim(page, true)`. */
async function dimmableCamera(page: Page) {
  await page.addInitScript(() => {
    const state = window as unknown as { dark: boolean };
    state.dark = false;
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 1600;
      const ctx = canvas.getContext("2d")!;
      const draw = () => {
        ctx.fillStyle = state.dark ? "#3a3833" : "#efede6";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = state.dark ? "#141414" : "#222222";
        ctx.font = "44px monospace";
        for (let y = 120, i = 1; y < canvas.height - 100; y += 70, i++)
          ctx.fillText(`Item ${i}  ${i}.99`, 160, y);
      };
      draw();
      setInterval(draw, 100);
      return canvas.captureStream(10);
    };
  });
}

/** Which of the two pictures above each photo in the strip shows. */
function shades(strip: Locator) {
  return strip.locator("img").evaluateAll((all) =>
    all.map((el) => {
      const img = el as HTMLImageElement;
      if (!img.complete || img.naturalWidth === 0) return "loading";
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[0]! > 128 ? "lit" : "dark";
    }),
  );
}

async function dim(page: Page, dark: boolean) {
  await page.evaluate((on) => ((window as unknown as { dark: boolean }).dark = on), dark);
  // Long enough for the fake camera to draw and send the new picture.
  await page.waitForTimeout(500);
}

// A warned camera photo shows Retake, which must not make the hint block taller.
test("Retake on a warned camera photo keeps the layout still (375px)", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signUp(page, uniqueEmail("retake-layout"));
  await dimmableCamera(page);
  await page.goto("/app/upload?capture=1");
  const camera = page.getByRole("dialog", { name: "Camera" });
  const shutter = camera.getByRole("button", { name: "Take photo" });
  await expect(shutter).toBeEnabled({ timeout: 15_000 });
  await shutter.click();
  await expect(camera.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await dim(page, true);
  await shutter.click();
  await expect(camera.getByRole("img", { name: "Photo 2" })).toBeVisible();
  await camera.getByRole("button", { name: /Done/ }).click();

  const review = page.getByRole("dialog", { name: "Review photos" });
  await openCrop(review);
  const spots = {
    stage: review.getByTestId("stage"),
    primary: review.getByTestId("primary"),
    photos: review.getByRole("list", { name: "Photos to upload" }),
  };
  const rects = async () => {
    const out: Record<string, number[]> = {};
    for (const [name, loc] of Object.entries(spots)) {
      const box = await loc.boundingBox();
      out[name] = box ? [box.x, box.y, box.width, box.height] : [];
    }
    return out;
  };
  const same = (a: Record<string, number[]>, b: Record<string, number[]>, when: string) => {
    for (const key of Object.keys(a)) {
      expect(b[key]!.length, `${when}: ${key}`).toBe(4);
      a[key]!.forEach((n, i) =>
        expect(
          Math.abs(n - b[key]![i]!),
          `${when}: ${key} ${a[key]} vs ${b[key]}`,
        ).toBeLessThanOrEqual(1),
      );
    }
  };
  const warning = review.getByTestId("photo-check");
  const retake = review.getByRole("button", { name: "Retake" });
  await expect(warning).toHaveCount(0);
  const base = await rects();

  await review.getByRole("button", { name: /^Photo 2/ }).click();
  await expect(warning).toHaveText("Photo looks dark. Retake it in more light.", {
    timeout: 15_000,
  });
  await expect(retake).toBeVisible();
  await page.waitForTimeout(400);
  same(base, await rects(), "warned photo with Retake");
  // The pill keeps its 32 px height and the row stays compact; only the hit area is 44 px.
  expect((await retake.boundingBox())!.height).toBeCloseTo(32, 0);
  expect((await warning.locator("..").boundingBox())!.height).toBeLessThanOrEqual(48);

  await review.getByRole("button", { name: "Done" }).click();
  await expect(review.getByRole("img", { name: /^Receipt preview/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(retake).toBeVisible();
  await page.waitForTimeout(400);
  same(base, await rects(), "preview with Retake");

  await review.getByRole("button", { name: /^Photo 1/ }).click();
  await expect(warning).toHaveCount(0);
  await page.waitForTimeout(400);
  same(base, await rects(), "back on the clean photo");
});
