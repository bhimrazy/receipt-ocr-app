import { describe, expect, it } from "vitest";
import { harnessEnabled } from "@/lib/ocr-local/harness-enabled";

describe("harnessEnabled", () => {
  it("is on in development", () => {
    expect(harnessEnabled({ NODE_ENV: "development" })).toBe(true);
  });

  it("is on in a preview build only when the flag is set", () => {
    const preview = { NODE_ENV: "production", VERCEL_ENV: "preview" };
    expect(harnessEnabled({ ...preview, OCR_LOCAL_HARNESS: "1" })).toBe(true);
    expect(harnessEnabled(preview)).toBe(false);
  });

  it("is off in production, flag or not", () => {
    expect(harnessEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(
      harnessEnabled({ NODE_ENV: "production", VERCEL_ENV: "production", OCR_LOCAL_HARNESS: "1" }),
    ).toBe(false);
    expect(harnessEnabled({ NODE_ENV: "production", OCR_LOCAL_HARNESS: "1" })).toBe(false);
  });
});
