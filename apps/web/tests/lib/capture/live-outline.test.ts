import type { Quad } from "@receipt-ocr/vision";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLiveOutline } from "@/lib/capture/live-outline";

const quad: Quad = [
  { x: 0.2, y: 0.1 },
  { x: 0.8, y: 0.1 },
  { x: 0.8, y: 0.9 },
  { x: 0.2, y: 0.9 },
];
const steady = { quad, sure: true, steadyMs: 1000 };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A check that takes `ms` from reading its frame to its answer. */
function check(live: ReturnType<typeof createLiveOutline>, ms: number, found: Quad | null) {
  const answer = live.startCheck();
  vi.advanceTimersByTime(ms);
  answer(steady, found);
}

it("counts the outline's age from when its frame was read, not from the answer", () => {
  const live = createLiveOutline();
  expect(live.read()).toBeNull();
  check(live, 400, quad);
  expect(live.read()).toEqual({ quad, sure: true });
  vi.advanceTimersByTime(101);
  expect(live.read()).toBeNull();
  // A check slower than the limit is already too old when it answers.
  check(live, 1200, quad);
  expect(live.read()).toBeNull();
});

it("does not take an outline kept through a failed check for a new one", () => {
  const live = createLiveOutline();
  check(live, 100, quad);
  check(live, 300, null);
  expect(live.read()).toEqual({ quad, sure: true });
  check(live, 200, null);
  expect(live.read()).toBeNull();
});

it("has none once cleared", () => {
  const live = createLiveOutline();
  check(live, 0, quad);
  live.clear();
  expect(live.read()).toBeNull();
});
