import { describe, expect, it } from "vitest";
import { photoCheckInfo, photoHint, warnedIssues } from "@/lib/capture/photo-check";
import { checkPhoto } from "@receipt-ocr/vision";

describe("photoHint", () => {
  it("says nothing when the photo is fine", () => {
    expect(photoHint([])).toBeNull();
  });

  it("gives one line for one issue", () => {
    expect(photoHint(["blurry"])).toBe(
      "Looks blurry. Hold still and retake if the text is hard to read.",
    );
    expect(photoHint(["glare"])).toContain("Glare");
  });

  it("names the worst issue and counts the rest", () => {
    expect(photoHint(["blurry", "dark"])).toBe(
      "Looks blurry. Hold still and retake if the text is hard to read. 1 more issue found.",
    );
    expect(photoHint(["dark", "glare", "overexposed"])).toMatch(
      /^Looks dark\..* 2 more issues found\.$/,
    );
  });
});

describe("warnedIssues", () => {
  it("keeps blurry out of the UI until it is calibrated, and keeps order", () => {
    expect(warnedIssues(["blurry", "dark", "glare"])).toEqual(["dark", "glare"]);
    expect(warnedIssues(["blurry"])).toEqual([]);
  });
});

describe("photoCheckInfo", () => {
  it("reports aggregate numbers, rounded, and whether a warning went unheeded", () => {
    const width = 64;
    const height = 64;
    const data = new Uint8ClampedArray(width * height * 4).fill(40);
    const info = photoCheckInfo(checkPhoto({ data, width, height }, null, "none"), 12.6);
    expect(info).toMatchObject({
      version: "q1",
      issues: ["dark"],
      retaken: false,
      ms: 13,
    });
    expect(Number.isInteger(info.p95)).toBe(true);
    expect(Object.keys(info).sort()).toEqual(
      ["glare", "issues", "laplacian", "ms", "p5", "p95", "retaken", "sharpness", "version"].sort(),
    );
  });
});
