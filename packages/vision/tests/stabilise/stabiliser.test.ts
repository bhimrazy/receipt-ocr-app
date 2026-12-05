import { describe, expect, it } from "vitest";
import type { Quad } from "../../src/geometry";
import {
  createStabiliser,
  HIDE_AFTER_MS,
  interpolate,
  quadDistance,
  snapQuad,
  SURE_AFTER_MS,
  UNSURE_AFTER_MS,
  type Stabiliser,
} from "../../src/stabilise/stabiliser";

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
const make = () => createStabiliser({ width: W, height: H });

/** Feeds `check` every `step` ms from `from` for `ms` ms; returns the last result and end time. */
function run(s: Stabiliser, check: Check, from: number, ms: number, step: number) {
  let last = s.push(check, from);
  let t = from;
  while (t - from < ms) last = s.push(check, (t += step));
  return { last, t };
}

describe.each([4, 6, 8])("createStabiliser at %i checks a second", (hz) => {
  const step = 1000 / hz;

  it("is sure after SURE_AFTER_MS of apply checks, not before", () => {
    const s = make();
    expect(run(s, apply(base), 0, SURE_AFTER_MS - step - 1, step).last.sure).toBe(false);
    const done = run(s, apply(base), 0, SURE_AFTER_MS + step, step);
    expect(done.last.sure).toBe(true);
  });

  it("leaves sure after UNSURE_AFTER_MS without apply, but not for one odd check", () => {
    const s = make();
    const { t } = run(s, apply(base), 0, 2000, step);
    expect(s.push(suggest(base), t + step).sure).toBe(true);
    expect(s.push(apply(base), t + 2 * step).sure).toBe(true);
    const left = run(s, suggest(base), t + 3 * step, UNSURE_AFTER_MS + step, step);
    expect(left.last.sure).toBe(false);
  });

  it("ignores a lone outlier and jumps to a different outline once it holds", () => {
    const s = make();
    const other = rect(0.05, 0.05, 0.4, 0.5);
    const { t } = run(s, apply(base), 0, 1500, step);
    expect(s.push(apply(other), t + step).quad![0].x).toBeCloseTo(0.2);
    expect(s.push(apply(base), t + 2 * step).jumps).toBe(0);
    let jumped = s.push(apply(other), t + 3 * step);
    for (let at = t + 4 * step; jumped.jumps === 0 && at < t + 3000; at += step) {
      jumped = s.push(apply(other), at);
    }
    expect(jumped.jumps).toBe(1);
    expect(jumped.quad![0].x).toBeCloseTo(0.05);
    expect(jumped.sure).toBe(false);
  });

  it("keeps the outline through a short gap and hides it after HIDE_AFTER_MS", () => {
    const s = make();
    const { t } = run(s, apply(base), 0, 1000, step);
    expect(s.push(none, t + step).quad).not.toBeNull();
    const gone = run(s, none, t + 2 * step, HIDE_AFTER_MS + step, step).last;
    expect(gone.quad).toBeNull();
  });
});

describe("createStabiliser", () => {
  it("shows the first detection at once and nothing before it", () => {
    const s = make();
    expect(s.push(none, 0).quad).toBeNull();
    expect(s.push(suggest(base), 100).quad).toEqual(base);
  });

  it("smooths by time: the same gap moves the outline further after a longer wait", () => {
    const a = make();
    const b = make();
    a.push(apply(base), 0);
    b.push(apply(base), 0);
    const moved = rect(0.22, 0.1, 0.8, 0.9);
    const shortStep = a.push(apply(moved), 100).quad![0].x;
    const longStep = b.push(apply(moved), 500).quad![0].x;
    expect(shortStep).toBeGreaterThan(0.2);
    expect(longStep).toBeGreaterThan(shortStep);
    expect(longStep).toBeLessThan(0.22);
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
      outs.push(s.push(apply(rect(0.2 + dx, 0.1, 0.8, 0.9)), i * (1000 / 6)).quad![0].x);
    }
    const spread = (v: number[]) => Math.max(...v.slice(10)) - Math.min(...v.slice(10));
    expect(spread(outs)).toBeLessThan(spread(ins) * 0.6);
  });

  it("does not become sure while the outline is still moving", () => {
    const s = make();
    let sure = false;
    for (let i = 0; i < 10; i++) {
      const dx = i * 0.012;
      sure = s.push(apply(rect(0.2 + dx, 0.1, 0.8, 0.9)), i * (1000 / 6)).sure;
    }
    expect(sure).toBe(false);
  });

  it("counts steady time and restarts it when the outline moves", () => {
    const s = make();
    const { last, t } = run(s, apply(base), 0, 1000, 1000 / 6);
    expect(last.steadyMs).toBeGreaterThan(900);
    const moved = run(s, apply(rect(0.3, 0.1, 0.9, 0.9)), t + 167, 800, 1000 / 6).last;
    expect(moved.steadyMs).toBeLessThan(700);
  });

  it("blends corners in the same order when the detector starts from another corner", () => {
    const s = make();
    run(s, apply(base), 0, 1500, 167);
    const turned = [base[1], base[2], base[3], base[0]] as Quad;
    const out = s.push(apply(turned), 1500 + 167).quad!;
    out.forEach((p, i) => {
      expect(Math.abs(p.x - base[i]!.x)).toBeLessThan(0.01);
      expect(Math.abs(p.y - base[i]!.y)).toBeLessThan(0.01);
    });
  });

  it("drops sure when a sure outline is panned, and gets it back once it holds still", () => {
    const s = make();
    const { t } = run(s, apply(base), 0, 2000, 167);
    expect(s.push(apply(base), t + 167).sure).toBe(true);
    let at = t + 167;
    let sure = true;
    for (let i = 1; i <= 12; i++) {
      at += 167;
      sure = s.push(apply(rect(0.2 + i * 0.01, 0.1, 0.8 + i * 0.01, 0.9)), at).sure;
    }
    expect(sure).toBe(false);
    const still = rect(0.32, 0.1, 0.92, 0.9);
    expect(run(s, apply(still), at + 167, 2500, 167).last.sure).toBe(true);
  });

  it("starts over after reset", () => {
    const s = make();
    run(s, apply(base), 0, 1500, 167);
    s.reset();
    expect(s.push(none, 5000)).toEqual({ quad: null, sure: false, steadyMs: 0, jumps: 0 });
  });
});

describe("quadDistance", () => {
  it("is the largest corner move as a share of the long side", () => {
    expect(quadDistance(base, rect(0.2, 0.1, 0.8, 0.9), 1000, 500)).toBe(0);
    expect(quadDistance(base, rect(0.3, 0.1, 0.8, 0.9), 1000, 500)).toBeCloseTo(0.1);
  });
});

describe("snapQuad", () => {
  it("draws the target at first and keeps the drawn quad until a corner is 2% away", () => {
    expect(snapQuad(null, base, W, H)).toBe(base);
    const nudge = rect(0.205, 0.1, 0.8, 0.9);
    expect(snapQuad(base, nudge, W, H)).toBe(base);
    const far = rect(0.23, 0.1, 0.8, 0.9);
    expect(snapQuad(base, far, W, H)).toBe(far);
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
