import {
  createStabiliser,
  gateDetections,
  isConvex,
  type Point,
  type Quad,
} from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import {
  arrowDelta,
  dragCorner,
  editFromDetection,
  editKey,
  FULL_QUAD,
  initialEdit,
  isDetected,
  isFullFrame,
  liveFromSteady,
  moveCorner,
  moveEdge,
  NUDGE,
  nudgeCorner,
  nudgeEdge,
  resetToDetected,
  rotateClockwise,
  rotatedSize,
  startingDetection,
  fullImage,
} from "@/lib/capture/edit-state";

const detected: Quad = [
  { x: 0.1, y: 0.2 },
  { x: 0.8, y: 0.15 },
  { x: 0.9, y: 0.9 },
  { x: 0.2, y: 0.85 },
];

describe("initial state", () => {
  it("defaults to the whole image when nothing was detected", () => {
    const s = initialEdit();
    expect(s.rotation).toBe(0);
    expect(isFullFrame(s.quad)).toBe(true);
    expect(s.filter).toBe("original");
  });

  it("starts on the detected outline", () => {
    const s = initialEdit(detected, "enhance");
    expect(s.quad).toEqual(detected);
    expect(isDetected(s)).toBe(true);
  });
});

describe("editFromDetection", () => {
  it("crops to a confident outline and defaults to Enhance", () => {
    const s = editFromDetection({ quad: detected, level: "apply" }, null);
    expect(s.quad).toEqual(detected);
    expect(s.filter).toBe("enhance");
  });

  describe("which quad a photo starts on", () => {
    const rows = [
      {
        name: "apply from the model",
        d: { quad: detected, level: "apply", detector: "model" },
        shown: "outline",
        unseen: "outline",
      },
      {
        name: "apply from the classical detector",
        d: { quad: detected, level: "apply", detector: "classical" },
        shown: "outline",
        unseen: "outline",
      },
      {
        name: "suggest from the model",
        d: { quad: detected, level: "suggest", detector: "model" },
        shown: "outline",
        unseen: "full",
      },
      {
        name: "suggest from the classical detector alone",
        d: { quad: detected, level: "suggest", detector: "classical" },
        shown: "full",
        unseen: "full",
      },
      { name: "none", d: { quad: null, level: "none" }, shown: "full", unseen: "full" },
    ] as const;
    for (const row of rows) {
      it(`${row.name}: shown ${row.shown}, unseen ${row.unseen}`, () => {
        const shown = editFromDetection(row.d, null, { shown: true });
        const unseen = editFromDetection(row.d, null);
        expect(shown.start).toBe(row.shown);
        expect(unseen.start).toBe(row.unseen);
        expect(isFullFrame(shown.quad)).toBe(row.shown === "full");
        expect(isFullFrame(unseen.quad)).toBe(row.unseen === "full");
        // The default filter follows the starting crop.
        expect(shown.filter).toBe(row.shown === "outline" ? "enhance" : "original");
      });
    }

    it("keeps the found outline for Auto crop when the photo starts whole", () => {
      const s = editFromDetection(
        { quad: detected, level: "suggest", detector: "classical" },
        null,
        {
          shown: true,
        },
      );
      expect(resetToDetected(fullImage(s)).quad).toEqual(detected);
      expect(fullImage(editFromDetection({ quad: detected, level: "apply" }, null)).start).toBe(
        "outline",
      );
    });
  });

  it("starts an unsure outline on the full image, offered through Auto crop", () => {
    const s = editFromDetection({ quad: detected, level: "suggest" }, null);
    expect(isFullFrame(s.quad)).toBe(true);
    expect(s.filter).toBe("original");
    expect(resetToDetected(s).quad).toEqual(detected);
  });

  it("keeps the session's filter either way", () => {
    expect(editFromDetection({ quad: detected, level: "suggest" }, "bw").filter).toBe("bw");
    expect(editFromDetection({ quad: null, level: "none" }, "bw").filter).toBe("bw");
  });
});

describe("rotation", () => {
  it("cycles through four quarter turns back to the start", () => {
    let s = initialEdit(detected);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      s = rotateClockwise(s);
      seen.push(s.rotation);
    }
    expect(seen).toEqual([90, 180, 270, 0]);
    s.quad.forEach((p, i) => {
      expect(p.x).toBeCloseTo(detected[i]!.x, 9);
      expect(p.y).toBeCloseTo(detected[i]!.y, 9);
    });
  });

  it("keeps the corners on the same paper after a turn, in top-left-first order", () => {
    const s = rotateClockwise(initialEdit(detected));
    // The old bottom-left (0.2, 0.85) is now top-left at (1 - 0.85, 0.2).
    expect(s.quad[0].x).toBeCloseTo(0.15, 9);
    expect(s.quad[0].y).toBeCloseTo(0.2, 9);
    expect(isDetected(s)).toBe(true);
    expect(isFullFrame(rotateClockwise(initialEdit()).quad)).toBe(true);
  });

  it("swaps width and height on quarter turns", () => {
    expect(rotatedSize(400, 300, 90)).toEqual({ width: 300, height: 400 });
    expect(rotatedSize(400, 300, 180)).toEqual({ width: 400, height: 300 });
  });
});

describe("moving corners", () => {
  it("moves a corner and clamps it inside the image", () => {
    const s = moveCorner(initialEdit(), 0, { x: -0.5, y: 0.1 });
    expect(s.quad[0]).toEqual({ x: 0, y: 0.1 });
  });

  it("refuses a move that would cross the crop over itself", () => {
    const s = initialEdit();
    expect(moveCorner(s, 0, { x: 1, y: 1 })).toBe(s);
    expect(moveCorner(s, 0, { x: 0.99, y: 0.99 })).toBe(s);
  });

  it("refuses to collapse two corners together", () => {
    const s = initialEdit();
    expect(moveCorner(s, 0, { x: 0.98, y: 0.01 })).toBe(s);
  });

  it("nudges with arrow keys, larger with Shift", () => {
    expect(arrowDelta("ArrowRight", false)).toEqual({ dx: 0.01, dy: 0 });
    expect(arrowDelta("ArrowUp", true)).toEqual({ dx: 0, dy: -0.05 });
    expect(arrowDelta("Enter", false)).toBeNull();
    const s = nudgeCorner(initialEdit(), 2, -0.05, -0.05);
    expect(s.quad[2].x).toBeCloseTo(0.95, 9);
    expect(s.quad[2].y).toBeCloseTo(0.95, 9);
  });
});

describe("dragging corners", () => {
  it("moves by the drag delta from where the drag started", () => {
    const s = initialEdit(detected);
    const moved = dragCorner(s, 1, detected, { x: -0.1, y: 0.05 });
    expect(moved.quad[1].x).toBeCloseTo(0.7, 9);
    expect(moved.quad[1].y).toBeCloseTo(0.2, 9);
    // Back to no delta is back to the start.
    expect(dragCorner(moved, 1, detected, { x: 0, y: 0 }).quad).toEqual(detected);
  });

  it("stops at the limit instead of refusing the move", () => {
    const s = initialEdit();
    const moved = dragCorner(s, 0, s.quad, { x: 2, y: 2 });
    expect(moved).not.toBe(s);
    expect(isConvex(moved.quad)).toBe(true);
    // It travelled most of the way to the opposite corner, along the diagonal.
    expect(moved.quad[0].x).toBeGreaterThan(0.4);
    expect(moved.quad[0].x).toBeCloseTo(moved.quad[0].y, 9);
  });
});

describe("moving edges", () => {
  const aspect = 3 / 4;
  /** Cross product of two edge directions in pixel proportions: 0 when parallel. */
  const parallel = (a: [Point, Point], b: [Point, Point]) =>
    (a[1].x - a[0].x) * aspect * (b[1].y - b[0].y) - (a[1].y - a[0].y) * (b[1].x - b[0].x) * aspect;

  it("returns the same state when the edge is already on the border", () => {
    const s = initialEdit();
    expect(moveEdge(s, 0, s.quad, { x: 0, y: -0.2 }, aspect)).toBe(s);
  });

  it("stops a tilted edge with its first corner on the border, still parallel", () => {
    const s = initialEdit(detected);
    const moved = moveEdge(s, 0, detected, { x: 0, y: -1 }, aspect);
    const [tl, tr] = moved.quad;
    expect(Math.min(tl.y, tr.y)).toBeCloseTo(0, 9);
    expect(Math.min(tl.y, tr.y)).toBeGreaterThanOrEqual(0);
    expect(parallel([detected[0], detected[1]], [tl, tr])).toBeCloseTo(0, 9);
    expect(moved.quad[2]).toEqual(detected[2]);
    expect(moved.quad[3]).toEqual(detected[3]);
  });

  it("stops at the minimum gap when dragged past the opposite edge", () => {
    const s = initialEdit();
    const moved = moveEdge(s, 0, s.quad, { x: 0, y: 3 }, aspect);
    const q = moved.quad;
    expect(isConvex(q)).toBe(true);
    const gap = Math.hypot(q[0].x - q[3].x, q[0].y - q[3].y);
    expect(gap).toBeGreaterThanOrEqual(0.04);
    expect(gap - 0.04).toBeLessThan(1e-3);
    expect(q[0].y).toBeCloseTo(q[1].y, 9);
  });

  it("ignores movement along the edge", () => {
    const s = initialEdit(detected);
    const along = {
      x: (detected[1].x - detected[0].x) / 2,
      y: (detected[1].y - detected[0].y) / 2,
    };
    expect(moveEdge(s, 0, detected, along, 1)).toBe(s);
  });

  it("does not drift: the same drag gives the same quad", () => {
    const s = initialEdit(detected);
    const delta = { x: 0.03, y: 0.08 };
    const once = moveEdge(s, 3, detected, delta, aspect);
    expect(moveEdge(s, 3, detected, delta, aspect).quad).toEqual(once.quad);
    expect(moveEdge(once, 3, detected, delta, aspect)).toBe(once);
    expect(moveEdge(once, 3, detected, { x: 0, y: 0 }, aspect).quad).toEqual(detected);
  });

  it("keeps edge 0 as the visual top after a turn", () => {
    const turned = rotateClockwise(initialEdit(detected));
    const moved = nudgeEdge(turned, 0, 0, NUDGE, 1 / aspect);
    const [tl, tr, br, bl] = moved.quad;
    expect(tl.y).toBeGreaterThan(turned.quad[0].y);
    expect(tr.y).toBeGreaterThan(turned.quad[1].y);
    expect(br).toEqual(turned.quad[2]);
    expect(bl).toEqual(turned.quad[3]);
    expect(Math.max(tl.y, tr.y)).toBeLessThan(Math.min(br.y, bl.y));
  });

  it("is no longer the detected outline, and changes the key", () => {
    const s = initialEdit(detected);
    const moved = nudgeEdge(s, 1, NUDGE, 0, aspect);
    expect(isDetected(moved)).toBe(false);
    expect(editKey(moved)).not.toBe(editKey(s));
  });

  it("nudges across the edge only", () => {
    const s = initialEdit();
    const down = nudgeEdge(s, 0, 0, NUDGE, aspect);
    expect(down.quad[0].y).toBeCloseTo(NUDGE, 9);
    expect(down.quad[1].y).toBeCloseTo(NUDGE, 9);
    expect(down.quad[0].x).toBeCloseTo(0, 9);
    expect(nudgeEdge(s, 0, -NUDGE, 0, aspect)).toBe(s);
    const left = nudgeEdge(s, 1, -NUDGE, 0, aspect);
    expect(left.quad[1].x).toBeCloseTo(1 - NUDGE, 9);
    expect(left.quad[2].x).toBeCloseTo(1 - NUDGE, 9);
  });
});

describe("reset and keys", () => {
  it("switches between the whole image and the detected outline", () => {
    const s = fullImage(initialEdit(detected));
    expect(s.quad).toEqual(FULL_QUAD);
    expect(resetToDetected(s).quad).toEqual(detected);
    const none = initialEdit();
    expect(resetToDetected(none)).toBe(none);
  });

  it("changes the key when anything that affects the output changes", () => {
    const s = initialEdit();
    const keys = new Set([
      editKey(s),
      editKey(rotateClockwise(s)),
      editKey(nudgeCorner(s, 0, 0.1, 0.1)),
      editKey({ ...s, filter: "bw" }),
    ]);
    expect(keys.size).toBe(4);
    expect(editKey(initialEdit())).toBe(editKey(s));
  });
});

describe("startingDetection", () => {
  const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const live = rect(0.2, 0.1, 0.8, 0.9);
  const same = rect(0.21, 0.11, 0.79, 0.9);
  const moved = rect(0.05, 0.05, 0.4, 0.5);
  const found =
    (
      quad: Quad | null,
      level: "apply" | "suggest" | "none" = "apply",
      detector?: "model" | "classical",
    ) =>
    async () => ({ quad, level, ...(detector ? { detector } : {}) });

  it("leaves photos that did not come from the camera on the plain detection", async () => {
    await expect(startingDetection(undefined, found(same))).resolves.toEqual({
      quad: same,
      level: "apply",
    });
  });

  it("applies a sure outline only when the photo shows the same paper", async () => {
    await expect(startingDetection({ quad: live, sure: true }, found(same))).resolves.toEqual({
      quad: live,
      level: "apply",
    });
  });

  it("uses the photo's own detection, held to suggest, when it disagrees with a sure outline", async () => {
    await expect(startingDetection({ quad: live, sure: true }, found(moved))).resolves.toEqual({
      quad: moved,
      level: "suggest",
    });
    await expect(
      startingDetection({ quad: live, sure: true }, found(null, "none")),
    ).resolves.toEqual({ quad: null, level: "none" });
  });

  it("uses the photo's own detection, held to suggest, for a dashed outline", async () => {
    await expect(startingDetection({ quad: live, sure: false }, found(same))).resolves.toEqual({
      quad: same,
      level: "suggest",
    });
  });

  it.each([
    ["sure live, photo disagrees", true, moved, "apply", moved],
    ["sure live, model finds nothing", true, null, "none", FULL_QUAD],
    ["dashed live, photo disagrees", false, moved, "apply", moved],
    ["dashed live, model finds nothing", false, null, "none", FULL_QUAD],
  ] as const)(
    "never starts the shown photo on a stale viewfinder outline: %s",
    async (_, sure, quad, level, start) => {
      const detection = await startingDetection({ quad: live, sure }, found(quad, level, "model"));
      const edit = editFromDetection(detection, null, { shown: true });
      expect(edit.quad).toEqual(start);
      expect(edit.detected).toEqual(quad);
      expect(edit.start).toBe(quad ? "outline" : "full");
      // Uploaded without opening it: the whole photo, nothing cropped.
      const unseen = editFromDetection(detection, null);
      expect(unseen.quad).toEqual(FULL_QUAD);
      expect(unseen.start).toBe("full");
    },
  );

  it("detects on the photo when the viewfinder showed nothing, and never applies it", async () => {
    await expect(startingDetection(null, found(same))).resolves.toEqual({
      quad: same,
      level: "suggest",
    });
    await expect(startingDetection(null, found(null, "none"))).resolves.toEqual({
      quad: null,
      level: "none",
    });
  });

  it("drops a sure outline left behind by one missed check or one odd check", async () => {
    const step = 1000 / 6;
    for (const next of [
      { quad: null, level: "none" as const },
      { quad: moved, level: "apply" as const },
    ]) {
      const s = createStabiliser({ width: 1000, height: 1000 });
      let t = 0;
      let steady = s.push({ quad: live, level: "apply" }, t);
      while (!steady.sure && t < 5000) steady = s.push({ quad: live, level: "apply" }, (t += step));
      expect(steady.sure).toBe(true);
      steady = s.push(next, (t += step));
      const shot = liveFromSteady({ ...steady, steadyMs: 1000 }, 0);
      expect(shot?.sure).toBe(true);
      await expect(startingDetection(shot, found(next.quad, next.level))).resolves.toEqual({
        quad: next.quad,
        level: next.quad ? "suggest" : "none",
      });
    }
  });
  it("with the corner model, applies a sure outline only if the photo passes the gate too", async () => {
    const shot = { quad: live, sure: true };
    await expect(startingDetection(shot, found(same, "apply", "model"))).resolves.toEqual({
      quad: live,
      level: "apply",
      detector: "model",
    });
    // Same paper, but the two detectors disagree on the saved photo.
    await expect(startingDetection(shot, found(same, "suggest", "model"))).resolves.toEqual({
      quad: same,
      level: "suggest",
      detector: "model",
    });
  });

  it("keeps the #345 rule when the classical detector alone looked at the photo", async () => {
    const shot = { quad: live, sure: true };
    await expect(
      startingDetection(shot, found(same, "suggest", "classical")),
    ).resolves.toMatchObject({ level: "apply" });
  });

  it("labels a sure photo with the detector that looked at the photo", async () => {
    await expect(
      startingDetection({ quad: live, sure: true }, found(same, "suggest", "classical")),
    ).resolves.toMatchObject({ detector: "classical" });
  });

  it("carries the photo's detector through when it decides", async () => {
    await expect(startingDetection(null, found(same, "apply", "model"))).resolves.toEqual({
      quad: same,
      level: "suggest",
      detector: "model",
    });
  });
});

describe("the crop margin, from the camera to the crop", () => {
  const found = { score: 1, quad: detected };
  const gate = () => gateDetections({ quad: detected, confidence: 1, level: "apply" }, found);

  it("crops to the outline the viewfinder drew, and Auto crop goes back to that same one", async () => {
    const drawn = gate().quad!;
    expect(drawn).not.toEqual(detected);
    const edit = editFromDetection(
      await startingDetection({ quad: drawn, sure: true }, async () => gate()),
      null,
    );
    expect(edit.quad).toEqual(drawn);
    expect(resetToDetected(moveCorner(edit, 0, { x: 0.3, y: 0.3 })).quad).toEqual(drawn);
    expect(resetToDetected(fullImage(edit)).quad).toEqual(drawn);
  });

  it("leaves a corner the user moved exactly where they put it", () => {
    const edit = editFromDetection(gate(), null);
    const to = { x: 0.15, y: 0.25 };
    const moved = moveCorner(edit, 0, to);
    expect(moved.quad).toEqual([to, ...edit.quad.slice(1)]);
  });
});

describe("liveFromSteady", () => {
  const q: Quad = [
    { x: 0.2, y: 0.1 },
    { x: 0.8, y: 0.1 },
    { x: 0.8, y: 0.9 },
    { x: 0.2, y: 0.9 },
  ];

  it("has no outline when none shows", () => {
    expect(liveFromSteady({ quad: null, sure: false, steadyMs: 0 }, 0)).toBeNull();
  });

  it("calls a sure outline sure only after it has held still for 300 ms", () => {
    expect(liveFromSteady({ quad: q, sure: true, steadyMs: 299 }, 0)?.sure).toBe(false);
    expect(liveFromSteady({ quad: q, sure: true, steadyMs: 300 }, 0)?.sure).toBe(true);
    expect(liveFromSteady({ quad: q, sure: false, steadyMs: 5000 }, 0)?.sure).toBe(false);
  });

  it("ignores an outline last found more than half a second before the tap", () => {
    const steady = { quad: q, sure: true, steadyMs: 1000 };
    expect(liveFromSteady(steady, 500)?.sure).toBe(true);
    expect(liveFromSteady(steady, 501)).toBeNull();
  });
});
