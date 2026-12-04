import { describe, expect, it } from "vitest";
import { photoCheckInfo, photoHint, warnedIssues } from "@/lib/capture/photo-check";
import { checkPhoto } from "@receipt-ocr/vision";

describe("photoHint", () => {
  it("says nothing when the photo is fine", () => {
    expect(photoHint([], true)).toBeNull();
    expect(photoHint([], false)).toBeNull();
  });

  it("asks for a retake only when Retake is on screen", () => {
    expect(photoHint(["dark"], true)).toBe("Photo looks dark. Retake it in more light.");
    expect(photoHint(["dark"], false)).toBe("Photo looks dark, so some text may not be read.");
    for (const issue of ["dark", "glare", "overexposed", "blurry"] as const) {
      expect(photoHint([issue], false)).not.toMatch(/retake|more light|hold still/i);
    }
  });

  it("names the other issues instead of counting them", () => {
    expect(photoHint(["dark", "glare"], true)).toBe(
      "Photo looks dark. Retake it in more light. Also: glare.",
    );
    expect(photoHint(["glare", "overexposed", "no_outline"], false)).toBe(
      "Glare may hide some text. Also: too bright, no edges.",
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
