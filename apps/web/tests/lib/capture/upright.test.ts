import type { UprightResult } from "@receipt-ocr/ocr-local";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialEdit, rotateClockwise, type EditState } from "@/lib/capture/edit-state";
import {
  createUprightChecks,
  sharedDeadline,
  turnEdit,
  turnOf,
  uprightAllowed,
  uprightInfo,
  within,
  type UprightAnswer,
} from "@/lib/capture/upright";

const votes = { forward: 3, flipped: 0 };
const sure = (turn: 0 | 90 | 180 | 270): UprightAnswer => ({
  result: { sure: true, turn, read: 3, votes, ms: 412.6 },
});
const unsure: UprightAnswer = {
  result: { sure: false, turn: 0, reason: "unread", read: 8, votes, ms: 900 },
};
const failed: UprightAnswer = { failed: true };

const cropped: EditState = initialEdit([
  { x: 0.1, y: 0.2 },
  { x: 0.9, y: 0.2 },
  { x: 0.9, y: 0.8 },
  { x: 0.1, y: 0.8 },
]);

afterEach(() => vi.useRealTimers());

describe("turnOf", () => {
  it("turns only for a sure answer", () => {
    expect(turnOf(sure(90))).toBe(90);
    expect(turnOf(sure(0))).toBe(0);
    expect(turnOf(unsure)).toBe(0);
    expect(turnOf(failed)).toBe(0);
    expect(turnOf(undefined)).toBe(0);
  });
});

describe("turnEdit", () => {
  it("turns the edit clockwise by quarter turns, crop and outline with it", () => {
    expect(turnEdit(cropped, 0)).toBe(cropped);
    expect(turnEdit(cropped, 90)).toEqual(rotateClockwise(cropped));
    const half = turnEdit(cropped, 180);
    expect(half.rotation).toBe(180);
    expect(half.quad).toEqual(rotateClockwise(rotateClockwise(cropped)).quad);
    expect(turnEdit(cropped, 270).rotation).toBe(270);
  });
});

describe("uprightInfo", () => {
  const at = (rotation: EditState["rotation"]) => ({ ...cropped, rotation });

  it("reports nothing for a photo the check never ran on", () => {
    expect(uprightInfo(undefined, cropped)).toBeUndefined();
  });

  it("reports a turn it applied, and whether the user turned the photo again", () => {
    expect(uprightInfo({ answer: sure(90), applied: true }, at(90))).toEqual({
      decision: "turned",
      turn: 90,
      changed: false,
      ms: 413,
    });
    expect(uprightInfo({ answer: sure(90), applied: true }, at(180))).toMatchObject({
      decision: "turned",
      changed: true,
    });
  });

  it("reports a photo it found upright, and a user who turned it anyway", () => {
    expect(uprightInfo({ answer: sure(0), applied: false }, at(0))).toMatchObject({
      decision: "upright",
      turn: 0,
      changed: false,
    });
    expect(uprightInfo({ answer: sure(0), applied: false }, at(90))).toMatchObject({
      changed: true,
    });
  });

  it("reports a turn that came too late to apply, or no answer by the time it was sent", () => {
    expect(uprightInfo({ answer: sure(270), applied: false }, at(0))).toMatchObject({
      decision: "late",
      turn: 270,
      changed: false,
    });
    expect(uprightInfo({ applied: false }, at(0))).toEqual({
      decision: "late",
      turn: 0,
      changed: false,
    });
  });

  it("reports unsure and failed checks with no turn", () => {
    expect(uprightInfo({ answer: unsure, applied: false }, at(0))).toEqual({
      decision: "unsure",
      turn: 0,
      changed: false,
      ms: 900,
    });
    expect(uprightInfo({ answer: failed, applied: false }, at(90))).toEqual({
      decision: "failed",
      turn: 0,
      changed: true,
    });
  });
});

describe("within", () => {
  it("resolves with the value when it comes in time, and undefined once the wait is over", async () => {
    vi.useFakeTimers();
    await expect(within(Promise.resolve(5), 100)).resolves.toBe(5);
    const slow = within(new Promise<number>(() => {}), 100);
    await vi.advanceTimersByTimeAsync(100);
    await expect(slow).resolves.toBeUndefined();
    await expect(within(Promise.reject(new Error("x")), 100)).resolves.toBeUndefined();
  });
});

describe("uprightAllowed", () => {
  it("runs on a touch device that can run on-device OCR and isn't saving data", () => {
    expect(uprightAllowed({ coarse: true, unsupported: null })).toBe(true);
    expect(uprightAllowed({ coarse: false, unsupported: null })).toBe(false);
    expect(uprightAllowed({ coarse: true, unsupported: "no-simd" })).toBe(false);
    expect(
      uprightAllowed({ coarse: true, connection: { saveData: true }, unsupported: null }),
    ).toBe(false);
  });
});

describe("createUprightChecks", () => {
  const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap;
  const result = (turn: 0 | 90): UprightResult => ({ sure: true, turn, read: 3, votes, ms: 1 });

  it("asks once per blob, one photo at a time, in the order asked", async () => {
    const order: string[] = [];
    let release = () => {};
    const load = vi.fn(async (blob: Blob) => {
      order.push(`load ${await blob.text()}`);
      return bitmap();
    });
    const check = vi.fn(async () => {
      order.push("check");
      await new Promise<void>((resolve) => (release = resolve));
      return result(90);
    });
    const checks = createUprightChecks({ load, check });
    const a = new Blob(["a"]);
    const b = new Blob(["b"]);
    const first = checks.get(a);
    const second = checks.get(b);
    expect(checks.get(a)).toBe(first);
    await vi.waitFor(() => expect(order).toEqual(["load a", "check"]));
    expect(checks.peek(a)).toBeUndefined();
    release();
    await expect(first).resolves.toEqual({ result: result(90) });
    expect(checks.peek(a)).toEqual({ result: result(90) });
    await vi.waitFor(() => expect(order).toEqual(["load a", "check", "load b", "check"]));
    release();
    await second;
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("answers failed when the photo can't be decoded or checked, and goes on to the next", async () => {
    const checks = createUprightChecks({
      load: async (blob) => {
        if ((await blob.text()) === "bad") throw new Error("decode");
        return bitmap();
      },
      check: async () => result(0),
    });
    await expect(checks.get(new Blob(["bad"]))).resolves.toEqual({ failed: true });
    await expect(checks.get(new Blob(["good"]))).resolves.toEqual({ result: result(0) });
  });
  it("stop leaves queued photos failed without loading or checking them", async () => {
    let release = () => {};
    const load = vi.fn(async () => bitmap());
    const check = vi.fn(
      () => new Promise<UprightResult>((resolve) => (release = () => resolve(result(90)))),
    );
    const checks = createUprightChecks({ load, check });
    const running = checks.get(new Blob(["a"]));
    const queued = checks.get(new Blob(["b"]));
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    checks.stop();
    release();
    await expect(running).resolves.toEqual({ result: result(90) });
    await expect(queued).resolves.toEqual({ failed: true });
    await expect(checks.get(new Blob(["c"]))).resolves.toEqual({ failed: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe("sharedDeadline", () => {
  it("makes several waits share one deadline", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const wait = sharedDeadline(4000);
    const never = () => new Promise<string>(() => {});
    const results: (string | undefined)[] = [];
    const run = (async () => {
      for (let i = 0; i < 3; i++) results.push(await wait(never()));
    })();
    await vi.advanceTimersByTimeAsync(4010);
    await run;
    expect(results).toEqual([undefined, undefined, undefined]);
    expect(Date.now() - start).toBeLessThan(4100);
  });

  it("still returns an answer already in after the deadline passed", async () => {
    vi.useFakeTimers();
    const wait = sharedDeadline(1000);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(wait(Promise.resolve("in"))).resolves.toBe("in");
  });
});
