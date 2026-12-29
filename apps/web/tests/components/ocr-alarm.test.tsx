import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OcrAlarm } from "@/components/admin/ops/ocr-alarm";

const text = (failureKind: string, scans = 14) =>
  renderToStaticMarkup(
    <OcrAlarm
      failure={{
        model: "anthropic:claude-haiku-5-5",
        failureKind,
        scans,
        since: new Date("2026-12-03T09:12:00Z"),
      }}
    />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("OcrAlarm", () => {
  it("names the model, the failure, since when, how many scans and what to check", () => {
    const shown = text("not-configured");
    expect(shown).toContain("The first OCR model, Claude Haiku 5.5, keeps failing");
    expect(shown).toContain("failed on 14 scans since 3 Dec 2026, 09:12 UTC");
    expect(shown).toContain("Not configured (the provider refused the calls)");
    expect(shown).toContain("Check the API key, the credit balance and the key's access");
  });

  it("has something to check for every other kind", () => {
    for (const kind of ["rate-limited", "timeout", "invalid-output", "refused", "provider-error"]) {
      expect(text(kind)).toMatch(/Check the provider's|put another model first/);
    }
  });
});
