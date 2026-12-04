import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";
import { SiteFooter } from "@/components/site-footer";
import { llmsFullTxt, llmsTxt } from "@/lib/llms";
import { receiptToCsvEnabled } from "@/lib/receipt-to-csv/enabled";

describe("receiptToCsvEnabled", () => {
  it("follows RECEIPT_TO_CSV_PAGE when it is set", () => {
    expect(receiptToCsvEnabled({ NODE_ENV: "production", RECEIPT_TO_CSV_PAGE: "1" })).toBe(true);
    expect(receiptToCsvEnabled({ NODE_ENV: "development", RECEIPT_TO_CSV_PAGE: "0" })).toBe(false);
  });

  it("is off in a production build and on in next dev when unset", () => {
    expect(receiptToCsvEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(receiptToCsvEnabled({ NODE_ENV: "production", VERCEL_ENV: "production" })).toBe(false);
    expect(receiptToCsvEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(receiptToCsvEnabled({ NODE_ENV: "test" })).toBe(false);
  });

  it("treats any other value as unset", () => {
    expect(receiptToCsvEnabled({ NODE_ENV: "production", RECEIPT_TO_CSV_PAGE: "true" })).toBe(
      false,
    );
  });
});

describe("links to the page", () => {
  afterEach(() => vi.unstubAllEnvs());

  const surfaces = () => ({
    sitemap: sitemap()
      .map((entry) => entry.url)
      .join(" "),
    llms: llmsTxt(),
    llmsFull: llmsFullTxt(),
    footer: renderToStaticMarkup(<SiteFooter />),
  });

  it("appear in the sitemap, llms.txt, its FAQ and the footer when the flag is on", () => {
    vi.stubEnv("RECEIPT_TO_CSV_PAGE", "1");
    const { sitemap, llms, llmsFull, footer } = surfaces();
    expect(sitemap).toContain("/receipt-to-csv");
    expect(llms).toMatch(/- \[Receipt to CSV\]\(https:\/\/[^)]+\/receipt-to-csv\)/);
    expect(llmsFull).toContain("### Can I try it without an account?");
    expect(footer).toContain('href="/receipt-to-csv"');
  });

  it("are nowhere when it is off", () => {
    vi.stubEnv("RECEIPT_TO_CSV_PAGE", "0");
    for (const [surface, text] of Object.entries(surfaces())) {
      expect(text, surface).not.toMatch(/receipt-to-csv|Receipt to CSV|without an account/);
    }
  });
});
