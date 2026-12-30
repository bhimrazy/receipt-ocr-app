import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const scope = { organizationId: "org-1", userId: "user-1", role: "owner" };
const state = vi.hoisted(() => ({ scope: null as unknown }));
const counts = vi.fn();
const stalledReceiptJob = vi.fn();
const kickJob = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
const counts_ = { total: 4, needsReview: 1, failed: 0, inFlight: 2 };

vi.mock("@/lib/session", () => ({ getActiveScope: async () => state.scope }));
vi.mock("@receipt-ocr/core", async () => {
  const { Context } = await import("effect");
  return {
    JobQueue: Context.GenericTag("JobQueue"),
    ReceiptRepo: Context.GenericTag("ReceiptRepo"),
  };
});
vi.mock("@/lib/jobs", () => ({ kickJob }));
vi.mock("@/lib/log", () => ({
  errorFields: (error: Error) => ({ type: error.name }),
  logger: { error: logError },
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));
vi.mock("@/lib/http", async () => {
  const { NextResponse } = await import("next/server");
  return {
    jsonError: (status: number, error: string) => NextResponse.json({ error }, { status }),
    annotateCaller: () => {},
    withRequestEvent:
      (_spec: unknown, handler: (r: Request, c: unknown, e: Record<string, unknown>) => unknown) =>
      (request: Request, context?: unknown) =>
        handler(request, context, { event: "test" }),
    runRoute: async (
      program: import("effect").Effect.Effect<unknown, never, never>,
      ok: (value: never) => Response,
    ) => {
      const { Effect } = await import("effect");
      const { JobQueue, ReceiptRepo } = await import("@receipt-ocr/core");
      const value = await Effect.runPromise(
        (program as import("effect").Effect.Effect<unknown>).pipe(
          Effect.provideService(ReceiptRepo as never, { counts } as never),
          Effect.provideService(JobQueue as never, { stalledReceiptJob } as never),
        ),
      );
      return ok(value as never);
    },
  };
});

const { GET } = await import("@/app/api/receipts/status/route");

beforeEach(() => {
  counts.mockReset();
  stalledReceiptJob.mockReset().mockReturnValue(Effect.succeed(null));
  kickJob.mockReset();
  logError.mockReset();
  state.scope = scope;
});

describe("GET /api/receipts/status", () => {
  it("is 401 without a workspace scope", async () => {
    state.scope = null;
    expect((await GET(new Request("https://app.example/api/receipts/status"))).status).toBe(401);
    expect(counts).not.toHaveBeenCalled();
  });

  it("returns the counts for the caller's scope, uncached", async () => {
    counts.mockReturnValue(Effect.succeed(counts_));
    const res = await GET(new Request("https://app.example/api/receipts/status"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(counts_);
    expect(counts).toHaveBeenCalledWith(scope);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(kickJob).not.toHaveBeenCalled();
  });

  const poll = () => GET(new Request("https://app.example/api/receipts/status"));

  it("runs one stalled receipt job of the caller's workspace after the response", async () => {
    counts.mockReturnValue(Effect.succeed(counts_));
    stalledReceiptJob.mockReturnValue(Effect.succeed("job-1"));
    expect(await (await poll()).json()).toEqual(counts_);
    expect(stalledReceiptJob).toHaveBeenCalledExactlyOnceWith("org-1");
    expect(kickJob).toHaveBeenCalledExactlyOnceWith(
      "job-1",
      expect.objectContaining({ trigger: "poll" }),
    );
  });

  it("doesn't look for one when nothing is being read", async () => {
    counts.mockReturnValue(Effect.succeed({ ...counts_, inFlight: 0 }));
    expect((await poll()).status).toBe(200);
    expect(stalledReceiptJob).not.toHaveBeenCalled();
  });

  it("logs a failed look and still answers with the counts", async () => {
    counts.mockReturnValue(Effect.succeed(counts_));
    stalledReceiptJob.mockReturnValue(Effect.fail(new Error("down")));
    const res = await poll();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(counts_);
    expect(logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: "receipts.stalled_lookup_failed",
        error: { type: "Error" },
      }),
    );
    expect(kickJob).not.toHaveBeenCalled();
  });
});
