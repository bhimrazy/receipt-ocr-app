import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { coversAmounts, SupportWidgetClient } from "@/components/support-widget-client";

let pathname = "/app";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const launcher = (html: string) =>
  html.match(/<button[^>]*data-slot="support-launcher"[^>]*>/)?.[0];

describe("SupportWidgetClient launcher", () => {
  beforeEach(() => {
    pathname = "/app";
  });

  it("carries the menus' name and draws the brand mark, not a photo", () => {
    const html = renderToStaticMarkup(<SupportWidgetClient inApp />);
    expect(launcher(html)).toContain('aria-label="Help and feedback"');
    expect(launcher(html)).toContain('aria-expanded="false"');
    expect(html).toContain("<svg");
    expect(html).not.toContain("<img");
  });

  it("is smaller in the app than on the site, with a 44 px target in both", () => {
    const app = launcher(renderToStaticMarkup(<SupportWidgetClient inApp />))!;
    const site = launcher(renderToStaticMarkup(<SupportWidgetClient />))!;
    expect(app).toContain("size-11");
    expect(app).not.toContain("sm:size-12");
    expect(site).toContain("sm:size-12");
  });

  it("stays off the Scan page on phones, and nowhere else", () => {
    expect(launcher(renderToStaticMarkup(<SupportWidgetClient inApp />))).not.toContain(
      "data-quiet",
    );
    pathname = "/app/upload";
    expect(launcher(renderToStaticMarkup(<SupportWidgetClient inApp />))).toContain("data-quiet");
    // The site never hides by route.
    expect(launcher(renderToStaticMarkup(<SupportWidgetClient />))).not.toContain("data-quiet");
  });

  it("is off the receipts list and receipt pages at every width, and only there", () => {
    for (const path of ["/app/receipts", "/app/receipts/3f0c", "/app/receipts/3f0c-9a"])
      expect(coversAmounts(path), path).toBe(true);
    for (const path of [
      "/app",
      "/app/receipts/groups",
      "/app/receipts-old",
      "/app/spending",
      "/app/upload",
      "/app/settings/billing",
      "/receipt-to-csv",
    ])
      expect(coversAmounts(path), path).toBe(false);

    const html = renderToStaticMarkup(<SupportWidgetClient inApp />);
    expect(html).not.toContain("data-away");
    expect(html).not.toContain("data-launcher-away");
    pathname = "/app/receipts/3f0c";
    const receipt = renderToStaticMarkup(<SupportWidgetClient inApp />);
    expect(launcher(receipt)).toContain("data-away");
    expect(launcher(receipt)).toContain(" data-[away]:hidden");
    expect(receipt).toContain("data-launcher-away");
  });

  it("in the app, hides at every width while a selection bar shows", () => {
    const app = launcher(renderToStaticMarkup(<SupportWidgetClient inApp />))!;
    expect(app).toContain("[:root:has([data-slot=selection-bar])_&amp;]:hidden");
    expect(app).not.toContain("max-md:[:root:has");
  });
});
