import { describe, expect, it } from "vitest";
import { isFailing, type FailureRun } from "../src/ocr-health";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-03T09:00:00Z");
/** Failures over `hours`, checked `idle` hours after the last one. */
const run = (kind: string, hours: number, over: Partial<FailureRun> & { idle?: number } = {}) => {
  const { idle = 0, ...rest } = over;
  return {
    kind,
    scans: 3,
    users: 1,
    since: new Date(START),
    latest: new Date(START + hours * HOUR),
    now: new Date(START + (hours + idle) * HOUR),
    ...rest,
  };
};

describe("isFailing", () => {
  it("needs three scans, at any pace", () => {
    expect(isFailing(run("not-configured", 24 * 10))).toBe(true);
    expect(isFailing(run("not-configured", 24 * 20, { scans: 2 }))).toBe(false);
  });

  it("counts a dead key's hours up to now, so one burst is enough", () => {
    expect(isFailing(run("not-configured", 0.1, { scans: 20, idle: 5 }))).toBe(false);
    expect(isFailing(run("not-configured", 0.1, { scans: 20, idle: 6 }))).toBe(true);
  });

  it.each(["provider-error", "rate-limited"])("counts %s up to the last failure", (kind) => {
    expect(isFailing(run(kind, 5.9, { scans: 200, idle: 100 }))).toBe(false);
    expect(isFailing(run(kind, 6))).toBe(true);
  });

  it.each(["timeout", "refused", "invalid-output"])("needs two users for %s", (kind) => {
    expect(isFailing(run(kind, 48, { scans: 10 }))).toBe(false);
    expect(isFailing(run(kind, 48, { users: 2 }))).toBe(true);
    expect(isFailing(run(kind, 5.9, { users: 2, idle: 100 }))).toBe(false);
  });
});
