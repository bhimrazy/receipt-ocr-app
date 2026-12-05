import { describe, expect, it } from "vitest";
import type { Quad } from "../../src/geometry";
import {
  createStabiliser,
  interpolate,
  LOST_AFTER_CHECKS,
  quadDistance,
  type Stabiliser,
} from "../../src/stabilise/stabiliser";

const STEP = 1000 / 6;
const W = 1000;
const H = 1000;
const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const base = rect(0.2, 0.1, 0.8, 0.9);
const apply = (quad: Quad) => ({ quad, level: "apply" as const });
const suggest = (quad: Quad) => ({ quad, level: "suggest" as const });
const none = { quad: null, level: "none" as const };

type Check = Parameters<Stabiliser["push"]>[0];
/** Feeds checks one STEP apart starting at check `from`; returns the last result. */
function feed(s: Stabiliser, checks: Check[], from = 0) {
  let last = s.push(null, -1);
  checks.forEach((c, i) => (last = s.push(c, (from + i) * STEP)));
  return last;
}
const make = (reducedMotion = false) => createStabiliser({ width: W, height: H, reducedMotion });

describe("createStabiliser", () => {
  it("shows the first detection at once and nothing before it", () => {
    const s = make();
    expect(s.push(none, 0).quad).toBeNull();
    expect(s.push(suggest(base), STEP).quad).toEqual(base);
  });

  it("moves the target halfway to each new check and ignores changes inside the dead zone", () => {
    const s = make();
    s.push(apply(base), 0);
    const moved = s.push(apply(rect(0.22, 0.1, 0.8, 0.9)), STEP).quad!;
    expect(moved[0].x).toBeCloseTo(0.21);
    const still = s.push(apply(rect(0.2105, 0.1, 0.8, 0.9)), 2 * STEP).quad!;
    expect(still[0].x).toBeCloseTo(0.21);
  });

  it("smooths jitter: output moves less than the input noise", () => {
    const s = make();
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.03;
    const ins: number[] = [];
    const outs: number[] = [];
    for (let i = 0; i < 60; i++) {
      const dx = noise();
      ins.push(0.2 + dx);
      outs.push(s.push(apply(rect(0.2 + dx, 0.1, 0.8, 0.9)), i * STEP).quad![0].x);
    }
    const spread = (v: number[]) => Math.max(...v.slice(10)) - Math.min(...v.slice(10));
    expect(spread(outs)).toBeLessThan(spread(ins) * 0.7);
  });

  it("ignores one outlier and jumps after two that agree", () => {
    const s = make();
    const other = rect(0.05, 0.05, 0.4, 0.5);
    feed(s, [apply(base), apply(base)]);
    expect(s.push(apply(other), 3 * STEP).quad![0].x).toBeCloseTo(0.2);
    expect(s.push(apply(base), 4 * STEP).jumps).toBe(0);
    s.push(apply(other), 5 * STEP);
    const jumped = s.push(apply(other), 6 * STEP);
    expect(jumped.quad).toEqual(other);
    expect(jumped.jumps).toBe(1);
    expect(jumped.sure).toBe(false);
  });

  it("keeps the outline through a missed check and loses it after enough", () => {
    const s = make();
    feed(s, [apply(base), apply(base)]);
    for (let i = 0; i < LOST_AFTER_CHECKS - 1; i++) {
      expect(s.push(none, (3 + i) * STEP).quad).not.toBeNull();
    }
    expect(s.push(none, 6 * STEP).quad).toBeNull();
  });

  it("is sure after three apply checks over 400 ms, not before", () => {
    const s = make();
    expect(s.push(apply(base), 0).sure).toBe(false);
    expect(s.push(apply(base), STEP).sure).toBe(false);
    expect(s.push(apply(base), 2 * STEP).sure).toBe(false);
    expect(s.push(apply(base), 3 * STEP).sure).toBe(true);
  });

  it("does not become sure while the outline is still moving", () => {
    const s = make();
    let sure = false;
    for (let i = 0; i < 6; i++) {
      const dx = i * 0.012;
      sure = s.push(apply(rect(0.2 + dx, 0.1, 0.8, 0.9)), i * STEP).sure;
    }
    expect(sure).toBe(false);
  });

  it("leaves sure only after three checks not at apply", () => {
    const s = make();
    feed(s, Array(5).fill(apply(base)));
    expect(s.push(suggest(base), 6 * STEP).sure).toBe(true);
    expect(s.push(none, 7 * STEP).sure).toBe(true);
    expect(s.push(suggest(base), 8 * STEP).sure).toBe(false);
  });

  it("a single suggest between apply checks does not flip sure", () => {
    const s = make();
    feed(s, Array(5).fill(apply(base)));
    s.push(suggest(base), 6 * STEP);
    expect(s.push(apply(base), 7 * STEP).sure).toBe(true);
    expect(s.push(suggest(base), 8 * STEP).sure).toBe(true);
  });

  it("counts steady time and restarts it when the target moves", () => {
    const s = make();
    let out = feed(s, Array(7).fill(apply(base)));
    expect(out.steadyMs).toBeCloseTo(6 * STEP, 0);
    for (let i = 7; i < 12; i++) out = s.push(apply(rect(0.3, 0.1, 0.9, 0.9)), i * STEP);
    expect(out.steadyMs).toBeLessThan(5 * STEP);
  });

  it("uses a wider dead zone under reduced motion", () => {
    const s = make(true);
    s.push(apply(base), 0);
    expect(s.push(apply(rect(0.21, 0.1, 0.8, 0.9)), STEP).quad![0].x).toBeCloseTo(0.2);
  });

  it("starts over after reset", () => {
    const s = make();
    feed(s, Array(5).fill(apply(base)));
    s.reset();
    expect(s.push(none, 10 * STEP)).toEqual({ quad: null, sure: false, steadyMs: 0, jumps: 0 });
  });
});

describe("quadDistance", () => {
  it("is the largest corner move as a share of the long side", () => {
    expect(quadDistance(base, rect(0.2, 0.1, 0.8, 0.9), 1000, 500)).toBe(0);
    expect(quadDistance(base, rect(0.3, 0.1, 0.8, 0.9), 1000, 500)).toBeCloseTo(0.1);
  });
});

describe("interpolate", () => {
  const target = rect(0.4, 0.2, 0.9, 0.8);

  it("starts on the target when there is no quad yet", () => {
    expect(interpolate(null, target, 16)).toBe(target);
  });

  it("moves part of the way, further for a longer frame, and never past the target", () => {
    const a = interpolate(base, target, 16);
    const b = interpolate(base, target, 100);
    expect(a[0].x).toBeGreaterThan(base[0].x);
    expect(b[0].x).toBeGreaterThan(a[0].x);
    expect(b[0].x).toBeLessThan(target[0].x);
    expect(interpolate(base, target, 0)).toEqual(base);
  });
});
