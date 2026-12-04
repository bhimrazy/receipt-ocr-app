import { describe, expect, it } from "vitest";
import { editFromDetection, nudgeCorner, rotateClockwise } from "@/lib/capture/edit-state";
import {
  addCheck,
  announcementFor,
  checkToSend,
  photoCheckInfo,
  photoHint,
  shapeKeyOf,
  warnedIssues,
} from "@/lib/capture/photo-check";
import { checkPhoto, type Quad } from "@receipt-ocr/vision";

const square = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
] as Quad;
const edit = editFromDetection({ quad: square, level: "apply" }, "original");

describe("shapeKeyOf", () => {
  it("changes with the photo, the crop and the turn, not the filter", () => {
    const key = shapeKeyOf("a", edit);
    expect(shapeKeyOf("a", { ...edit, filter: "bw" })).toBe(key);
    expect(shapeKeyOf("b", edit)).not.toBe(key);
    expect(shapeKeyOf("a", rotateClockwise(edit))).not.toBe(key);
    expect(shapeKeyOf("a", nudgeCorner(edit, 0, 0.01, 0))).not.toBe(key);
  });
});

describe("checkToSend", () => {
  const info = { version: "q2" } as never;
  const made = (key: string, background = false) => ({
    key,
    check: {} as never,
    info,
    background,
  });

  it("sends a full-size check made for the crop being sent", () => {
    expect(checkToSend(made(shapeKeyOf("a", edit)), "a", edit)).toBe(info);
  });

  it("never sends a background check, even one for the same crop", () => {
    expect(checkToSend(made(shapeKeyOf("a", edit), true), "a", edit)).toBeUndefined();
  });

  it("never sends a check for another crop, or when there is no edit or check", () => {
    expect(checkToSend(made(shapeKeyOf("a", edit)), "a", rotateClockwise(edit))).toBeUndefined();
    expect(checkToSend(made(shapeKeyOf("a", edit)), "a", undefined)).toBeUndefined();
    expect(checkToSend(undefined, "a", edit)).toBeUndefined();
  });
});

describe("addCheck", () => {
  const made = (key: string) => ({ key, check: {} as never, info: {} as never });

  it("adds a check for a photo that has none", () => {
    expect(addCheck({}, "a", made("k1"))).toEqual({ a: made("k1") });
  });

  it("never replaces a check the photo already has", () => {
    const all = { a: made("real") };
    expect(addCheck(all, "a", made("background"))).toBe(all);
  });
});

describe("announcementFor", () => {
  it("speaks a warning once, and not again on re-checks of the same text", () => {
    const seen: Record<string, string> = {};
    expect(announcementFor(seen, "a", "Photo looks dark.")).toBe("Photo looks dark.");
    expect(announcementFor(seen, "a", "Photo looks dark.")).toBeNull();
    expect(announcementFor(seen, "a", "Photo looks dark.")).toBeNull();
  });

  it("speaks again when the text changes, and names the photo in a batch", () => {
    const seen: Record<string, string> = {};
    announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ");
    expect(announcementFor(seen, "a", "Glare may hide some text.", "Photo 1: ")).toBe(
      "Photo 1: Glare may hide some text.",
    );
  });

  it("clears the region for a clean photo, and says the state again when moving back", () => {
    const seen: Record<string, string> = {};
    announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ", true);
    expect(announcementFor(seen, "b", null, "Photo 2: ", true)).toBe("");
    expect(announcementFor(seen, "b", null, "Photo 2: ")).toBeNull();
    expect(announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ", true)).toBe(
      "Photo 1: Photo looks dark.",
    );
  });

  it("says the same text again on a second photo, named for that photo", () => {
    const seen: Record<string, string> = {};
    announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ", true);
    expect(announcementFor(seen, "b", "Photo looks dark.", "Photo 2: ", true)).toBe(
      "Photo 2: Photo looks dark.",
    );
  });

  it("speaks again after a retake: forgetting the photo makes the same text new", () => {
    const seen: Record<string, string> = {};
    announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ", true);
    expect(announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ")).toBeNull();
    delete seen.a;
    expect(announcementFor(seen, "a", "Photo looks dark.", "Photo 1: ")).toBe(
      "Photo 1: Photo looks dark.",
    );
  });

  it("clears when a warning goes away and speaks it again if it returns", () => {
    const seen: Record<string, string> = {};
    announcementFor(seen, "a", "Photo looks dark.");
    expect(announcementFor(seen, "a", null)).toBe("");
    expect(announcementFor(seen, "a", "Photo looks dark.")).toBe("Photo looks dark.");
  });
});

describe("photoHint", () => {
  it("says nothing when the photo is fine", () => {
    expect(photoHint([], true)).toBeNull();
    expect(photoHint([], false)).toBeNull();
  });

  it("asks for a retake only when Retake is on screen", () => {
    expect(photoHint(["dark"], true)).toBe("Photo looks dark. Retake it in more light.");
    expect(photoHint(["glare"], true)).toBe("Glare may hide text. Tilt the receipt and retake.");
    expect(photoHint(["dark"], false)).toBe("Photo looks dark, so some text may not be read.");
    for (const issue of ["dark", "glare", "overexposed", "blurry", "no_outline"] as const) {
      for (const adjusting of [true, false]) {
        expect(photoHint([issue], false, adjusting)).not.toMatch(/retake|more light|hold still/i);
      }
    }
  });

  it("only mentions dragging the corners where they can be dragged", () => {
    expect(photoHint(["no_outline"], false, true)).toMatch(/Drag the corners/);
    const preview = photoHint(["no_outline"], false, false)!;
    expect(preview).not.toMatch(/drag/i);
    expect(preview).toMatch(/Go back/);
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
      version: "q2",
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
