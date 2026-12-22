import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SupportWidgetClient } from "@/components/support-widget-client";

let pathname = "/app";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const launcher = (html: string) =>
  html.match(/<button[^>]*data-slot="support-launcher"[^>]*>/)?.[0];

describe("SupportWidgetClient launcher", () => {
  beforeEach(() => {
    pathname = "/app";
  });

  it("shows the author's photo with the menus' name", () => {
    const html = renderToStaticMarkup(<SupportWidgetClient inApp />);
    expect(launcher(html)).toContain('aria-label="Help and feedback"');
    expect(launcher(html)).toContain('aria-expanded="false"');
    expect(html).toContain("bhimraj-yadav-avatar.webp");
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
});
