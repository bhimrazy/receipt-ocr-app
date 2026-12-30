import { describe, expect, it } from "vitest";
import { initialEdit, rotateClockwise, type EditState } from "@/lib/capture/edit-state";
import { cornersOnPhoto, noteOriginal } from "@/lib/capture/note-original";
import { takeOriginal } from "@/lib/capture/original-photo";

const file = () => new File(["x"], "receipt.jpg", { type: "image/jpeg" });
const blob = new Blob(["photo"], { type: "image/jpeg" });
const outline: EditState["quad"] = [
  { x: 0.1, y: 0.2 },
  { x: 0.8, y: 0.25 },
  { x: 0.75, y: 0.9 },
  { x: 0.15, y: 0.85 },
];
const cropped: EditState = { ...initialEdit(), quad: outline };

describe("the photo behind an edited upload", () => {
  it("reports the crop on the photo itself, whichever way it was turned afterwards", () => {
    let turned = cropped;
    for (let i = 0; i < 4; i++) {
      cornersOnPhoto(turned).forEach((corner, at) => {
        expect(corner.x).toBeCloseTo(cropped.quad[at]!.x);
        expect(corner.y).toBeCloseTo(cropped.quad[at]!.y);
      });
      turned = rotateClockwise(turned);
    }
  });

  it("is noted when the photo was cropped, turned or filtered, and handed out once", () => {
    for (const edit of [
      cropped,
      rotateClockwise(initialEdit()),
      { ...initialEdit(), filter: "enhance" as const },
    ]) {
      const upload = file();
      noteOriginal(upload, blob, edit, true);
      expect(takeOriginal(upload)).toMatchObject({
        blob,
        edit: { rotation: edit.rotation, filter: edit.filter },
      });
      expect(takeOriginal(upload)).toBeUndefined();
    }
  });

  it("says who placed the corners, and whether a person saw them", () => {
    const noted = (edit: EditState, seen: boolean) => {
      const upload = file();
      noteOriginal(upload, blob, edit, seen);
      return takeOriginal(upload)?.edit;
    };
    const found = initialEdit(outline, "original", "apply");
    const [, ...others] = outline;
    const moved: EditState = { ...found, quad: [{ x: 0.3, y: 0.2 }, ...others] };
    const dropped = { ...found, quad: initialEdit().quad, filter: "bw" as const };
    expect(noted(found, false)).toMatchObject({ cropSource: "automatic", seen: false });
    expect(noted(rotateClockwise(found), true)).toMatchObject({
      cropSource: "automatic",
      seen: true,
    });
    expect(noted(moved, true)).toMatchObject({ cropSource: "adjusted", seen: true });
    expect(noted(cropped, true)).toMatchObject({ cropSource: "manual", seen: true });
    expect(noted(dropped, true)).toMatchObject({
      cropSource: "none",
      corners: initialEdit().quad,
    });
  });

  it("is not noted for an unedited photo, even one whose outline was only offered", () => {
    const upload = file();
    noteOriginal(upload, blob, initialEdit(), true);
    noteOriginal(upload, blob, { ...initialEdit(), detected: outline, level: "suggest" }, true);
    expect(takeOriginal(upload)).toBeUndefined();
  });
});
