import { OCR_DEADLINE_MS, receiptExtract, STALE_AFTER_MS } from "@receipt-ocr/core";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: vi.fn() } }));

const { DRAIN_CONCURRENCY, DRAIN_MAX_JOBS, ROUTE_BUDGET_MS, STOP_CLAIMING_BEFORE_MS } =
  await import("@/lib/jobs");
const drain = await import("@/app/api/jobs/drain/route");
const upload = await import("@/app/api/receipts/route");
const retry = await import("@/app/api/receipts/[id]/retry/route");
const poll = await import("@/app/api/receipts/[id]/route");
const listPoll = await import("@/app/api/receipts/status/route");

/** Loading the file, writing the result and the OCR chain's own abort grace. */
const JOB_OVERHEAD_MS = 8_000;
/** Reaping, logging and returning, outside the budget. */
const ROUTE_OVERHEAD_MS = 10_000;

/** The limits only work together: a change to one has to be weighed against the rest. */
describe("queue time limits", () => {
  it("a receipt claimed at the last moment finishes inside the budget", () => {
    expect(STOP_CLAIMING_BEFORE_MS).toBeGreaterThanOrEqual(OCR_DEADLINE_MS + JOB_OVERHEAD_MS);
  });

  it.each([
    ["drain", drain],
    ["upload", upload],
    ["retry", retry],
  ])("the budget fits the %s route's maxDuration, Vercel Hobby's 300 s at most", (_name, route) => {
    expect(route.maxDuration * 1000).toBeGreaterThanOrEqual(ROUTE_BUDGET_MS + ROUTE_OVERHEAD_MS);
    expect(route.maxDuration).toBeLessThanOrEqual(300);
  });

  it.each([
    ["receipt", poll],
    ["list", listPoll],
  ])("a job kicked by the %s poll fits its route's maxDuration", (_name, route) => {
    expect(route.maxDuration * 1000).toBeGreaterThanOrEqual(
      STOP_CLAIMING_BEFORE_MS + ROUTE_OVERHEAD_MS,
    );
  });

  it("each drain slot can start at least four reads that take the whole OCR deadline", () => {
    const window = ROUTE_BUDGET_MS - STOP_CLAIMING_BEFORE_MS;
    expect(window).toBeGreaterThanOrEqual(4 * OCR_DEADLINE_MS);
    // The job cap is for a flood of quick jobs; it must not end a pass of ordinary reads (5 s each).
    expect(DRAIN_MAX_JOBS).toBeGreaterThanOrEqual((DRAIN_CONCURRENCY * window) / 10_000);
  });

  it("a drain ends before the next 5-minute call, and well before its jobs read as orphaned", () => {
    expect(ROUTE_BUDGET_MS).toBeLessThan(5 * 60_000);
    expect(STALE_AFTER_MS).toBeGreaterThanOrEqual(2 * 5 * 60_000);
  });

  it("a receipt job's lease outlasts one attempt", () => {
    expect(receiptExtract.leaseSeconds * 1000).toBeGreaterThan(OCR_DEADLINE_MS + JOB_OVERHEAD_MS);
  });
});
