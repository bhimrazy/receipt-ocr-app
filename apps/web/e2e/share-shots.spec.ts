import { expect, test } from "@playwright/test";
import { addScans, signUp, uniqueEmail } from "./helpers";

test.describe.configure({ retries: 0 });

test("temporary: screenshots of the share notices", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("shots");
  await signUp(page, email);
  const storageState = await page.context().storageState();
  for (const name of ["left-out", "limit"]) {
    if (name === "limit") await addScans(email, 20, "today");
    for (const [width, theme] of [
      [390, "light"],
      [390, "dark"],
      [1440, "light"],
    ] as const) {
      const phone = width < 600;
      const context = await browser.newContext({
        storageState,
        viewport: { width, height: phone ? 844 : 900 },
        deviceScaleFactor: phone ? 2 : 1,
        isMobile: phone,
        hasTouch: phone,
        reducedMotion: "reduce",
        colorScheme: theme,
      });
      await context.addInitScript((value) => localStorage.setItem("theme", value), theme);
      const view = await context.newPage();
      await view.goto("/app/settings");
      await view.evaluate(async () => {
        const cache = await caches.open("receiptocr-shared");
        const files = [
          ["lunch.png", "image/png"],
          ["taxi.pdf", "application/pdf"],
        ];
        for (const [index, [file, type]] of files.entries()) {
          await cache.put(
            `/share-target/file/${index}`,
            new Response("x", {
              headers: {
                "x-shared-name": file!,
                "x-shared-type": type!,
                "x-shared-at": String(Date.now()),
                "x-shared-left-out": "2",
              },
            }),
          );
        }
      });
      await view.goto("/app/upload?shared=1");
      await expect(
        view.getByText(name === "limit" ? "weren't added" : "2 files were left out."),
      ).toBeVisible();
      await view.waitForTimeout(500);
      await view.screenshot({ path: test.info().outputPath(`${name}-${width}-${theme}.png`) });
      await context.close();
    }
  }
  throw new Error("Fails on purpose, so CI uploads the screenshots.");
});
