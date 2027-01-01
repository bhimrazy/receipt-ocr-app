import type { EventRecord } from "@receipt-ocr/core/telemetry";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromRecord } from "@/lib/telemetry/analytics";

type Scope = { organizationId: string; userId: string; role: string; impersonatedBy?: string };
const state = vi.hoisted(() => ({ scope: null as Scope | null, zone: "Asia/Kathmandu" }));
const repo = vi.hoisted(() => ({
  removeMany: vi.fn(),
  matchingIds: vi.fn(),
  exportRows: vi.fn(),
}));
const kickJob = vi.hoisted(() => vi.fn());
const emit = vi.hoisted(() => vi.fn());
const requireStepUp = vi.hoisted(() => vi.fn());
const limiter = vi.hoisted(() => ({ calls: [] as unknown[][], allowed: true }));
const after = vi.hoisted(() => vi.fn((task: () => unknown) => void task()));

vi.mock("@/lib/env", () => ({
  authEnv: {
    betterAuthUrl: "https://app.example",
    trustedOrigins: ["https://app.example"],
    ipAddress: {},
  },
}));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logger: { emit, error: vi.fn(), info: vi.fn() },
}));
vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/core")>()),
  hitRateLimit: (...args: unknown[]) => {
    limiter.calls.push(args);
    return Effect.succeed({ allowed: limiter.allowed, retryAfterSeconds: 30 });
  },
}));
// The repository is the only service these routes reach.
vi.mock("@/lib/runtime", async () => {
  const { ReceiptRepo } = await import("@receipt-ocr/core");
  const provide = (effect: Effect.Effect<unknown, unknown, never>) =>
    Effect.provideService(effect, ReceiptRepo, repo as never);
  return {
    runtime: {
      runPromiseExit: (effect: Effect.Effect<unknown, unknown, never>) =>
        Effect.runPromiseExit(provide(effect)),
      runPromise: (effect: Effect.Effect<unknown, unknown, never>) =>
        Effect.runPromise(provide(effect)),
    },
  };
});
vi.mock("@/lib/session", () => ({
  getSession: async () =>
    state.scope && { session: { id: "session-1" }, user: { id: state.scope.userId } },
  getActiveScope: async () => state.scope,
  requireActiveScope: async () => state.scope,
}));
vi.mock("@/lib/jobs", () => ({ kickJob }));
vi.mock("@/lib/step-up-check", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/step-up-check")>()),
  requireStepUp,
}));
// The viewer's zone, which decides the added day of undated receipts in a date range.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "tz" ? { value: state.zone } : undefined),
  }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after,
}));

const remove = await import("@/app/api/receipts/delete/route");
const ids = await import("@/app/api/receipts/ids/route");
const exporter = await import("@/app/api/receipts/export/route");
const { StepUpRequiredError } = await import("@/lib/step-up-check");

const ORIGIN = "https://app.example";
const ORG = "org-1";
const A = "6f1c1d1e-7a3b-4c2d-9e8f-0a1b2c3d4e5f";
const owner: Scope = { organizationId: ORG, userId: "user-1", role: "owner" };

function post(path: string, body: unknown, headers: Record<string, string> = { origin: ORIGIN }) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
const get = (path: string) => new Request(`${ORIGIN}${path}`);
const json = async (res: Response) => ({ status: res.status, body: await res.json() });

beforeEach(() => {
  state.scope = owner;
  for (const fn of Object.values(repo)) fn.mockReset();
  kickJob.mockReset();
  requireStepUp.mockReset().mockResolvedValue(undefined);
  limiter.calls.length = 0;
  limiter.allowed = true;
  after.mockClear();
});

describe("POST /api/receipts/delete", () => {
  const deleted = (n: number, skipped = 0) =>
    Effect.succeed({
      kind: "deleted",
      deleted: Array.from({ length: n }, (_, i) => `r${i}`),
      skipped,
      notFound: 0,
      jobId: n > 0 ? "job-1" : null,
      breakdown: { failed: n, needsReview: 0, recent: 1 },
    });
  /** The product event this request's log line stands for. */
  const productEvent = () => fromRecord(emit.mock.lastCall![0] as unknown as EventRecord);

  it("is 401 without a workspace, 403 cross-origin and 403 while impersonating", async () => {
    state.scope = null;
    expect(
      (await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: [A] }))).status,
    ).toBe(401);
    state.scope = owner;
    expect(
      (await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: [A] }, {})))
        .status,
    ).toBe(403);
    state.scope = { ...owner, impersonatedBy: "admin-1" };
    expect(
      (await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: [A] }))).status,
    ).toBe(403);
    expect(repo.removeMany).not.toHaveBeenCalled();
  });

  it("is 409 when the selection was made in another workspace", async () => {
    const res = await remove.POST(
      post("/api/receipts/delete", { organizationId: "org-2", ids: [A] }),
    );
    expect(res.status).toBe(409);
    expect(repo.removeMany).not.toHaveBeenCalled();
  });

  it("is 400 for a filter key or value it doesn't recognise, never a wider delete", async () => {
    for (const filter of ["status=failed&evil=1", "from=notaday", "status=everything", "q=a&q=b"]) {
      const res = await remove.POST(
        post("/api/receipts/delete", { organizationId: ORG, filter, expected: 3 }),
      );
      expect(res.status, filter).toBe(400);
    }
    expect(
      (await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: ["x"] }))).status,
    ).toBe(400);
    expect(repo.removeMany).not.toHaveBeenCalled();
  });

  it("deletes by ids, answers the counts and starts the file job", async () => {
    repo.removeMany.mockReturnValue(deleted(1));
    const res = await json(
      await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: [A] })),
    );
    expect(res).toEqual({ status: 200, body: { deleted: 1, skipped: 0, notFound: 0 } });
    expect(repo.removeMany).toHaveBeenCalledWith(owner, { ids: [A] }, false);
    expect(kickJob).toHaveBeenCalledWith("job-1", expect.objectContaining({ trigger: "delete" }));
  });

  it("counts for analytics what was deleted, not what was asked for", async () => {
    repo.removeMany.mockReturnValue(deleted(2, 1));
    await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: many(3) }));
    expect(productEvent()).toEqual({
      name: "receipts_deleted",
      userId: "user-1",
      workspaceId: ORG,
      props: { count: 2, source: "selection", failed: 2, needs_review: 0, recent: 1 },
    });

    await remove.POST(
      post("/api/receipts/delete", { organizationId: ORG, filter: "status=failed", expected: 3 }),
    );
    expect(productEvent()?.props).toMatchObject({ count: 2, source: "filter" });

    repo.removeMany.mockReturnValue(deleted(0, 3));
    await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: many(3) }));
    expect(productEvent()).toBeNull();

    repo.removeMany.mockReturnValue(Effect.succeed({ kind: "unchecked" }));
    await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: many(3) }));
    expect(productEvent()).toBeNull();
  });

  it("passes cleaned filters and the confirmed count; a changed list is 409", async () => {
    repo.removeMany.mockReturnValue(Effect.succeed({ kind: "changed", matched: 4 }));
    const res = await remove.POST(
      post("/api/receipts/delete", {
        organizationId: ORG,
        filter: "status=failed&q=cafe",
        expected: 3,
      }),
    );
    expect(res.status).toBe(409);
    expect(repo.removeMany).toHaveBeenCalledWith(
      owner,
      {
        filters: expect.objectContaining({
          status: "failed",
          q: "cafe",
          timeZone: "Asia/Kathmandu",
        }),
        expected: 3,
      },
      false,
    );
    expect(kickJob).not.toHaveBeenCalled();
  });

  const many = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());
  const refuseStepUp = () =>
    requireStepUp.mockImplementation(async (_session, action) => {
      throw new StepUpRequiredError(action, "required");
    });

  it("more than a page, by ids or by filter, needs a recent check and deletes nothing without it", async () => {
    refuseStepUp();
    for (const target of [{ ids: many(26) }, { filter: "", expected: 26 }]) {
      const res = await json(
        await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ...target })),
      );
      expect(res).toEqual({
        status: 403,
        body: { error: "Confirm it's you to continue.", code: "STEP_UP_REQUIRED" },
      });
    }
    expect(requireStepUp).toHaveBeenCalledWith(
      expect.objectContaining({ session: { id: "session-1" } }),
      "receipts.delete_all",
    );
    expect(repo.removeMany).not.toHaveBeenCalled();

    requireStepUp.mockResolvedValue(undefined);
    repo.removeMany.mockReturnValue(deleted(26));
    const res = await remove.POST(
      post("/api/receipts/delete", { organizationId: ORG, filter: "", expected: 26 }),
    );
    expect(res.status).toBe(200);
  });

  it("deletes nothing when the check itself fails", async () => {
    requireStepUp.mockRejectedValue(new Error("database down"));
    const res = await json(
      await remove.POST(post("/api/receipts/delete", { organizationId: ORG, ids: many(26) })),
    );
    expect(res).toEqual({ status: 500, body: { error: "Something went wrong. Try again." } });
    expect(repo.removeMany).not.toHaveBeenCalled();
  });

  it("up to a page never asks", async () => {
    refuseStepUp();
    repo.removeMany.mockReturnValue(deleted(25));
    for (const target of [{ ids: many(25) }, { filter: "", expected: 25 }]) {
      const res = await remove.POST(
        post("/api/receipts/delete", { organizationId: ORG, ...target }),
      );
      expect(res.status).toBe(200);
    }
    expect(requireStepUp).not.toHaveBeenCalled();
  });

  it("asks only once the request is otherwise good", async () => {
    refuseStepUp();
    const status = async (body: unknown) =>
      (await remove.POST(post("/api/receipts/delete", body))).status;
    expect(await status({ organizationId: "org-2", ids: many(26) })).toBe(409);
    expect(await status({ organizationId: ORG, filter: "evil=1", expected: 26 })).toBe(400);
    state.scope = { ...owner, impersonatedBy: "admin-1" };
    expect(await status({ organizationId: ORG, ids: many(26) })).toBe(403);
    expect(requireStepUp).not.toHaveBeenCalled();
  });
});

describe("GET /api/receipts/ids", () => {
  it("is 401 without a workspace and 409 for another workspace", async () => {
    state.scope = null;
    expect((await ids.GET(get(`/api/receipts/ids?org=${ORG}`))).status).toBe(401);
    state.scope = owner;
    expect((await ids.GET(get("/api/receipts/ids?org=org-2"))).status).toBe(409);
    expect((await ids.GET(get("/api/receipts/ids"))).status).toBe(409);
  });

  it("is 400 for an unknown param", async () => {
    expect((await ids.GET(get(`/api/receipts/ids?org=${ORG}&ids=${A}`))).status).toBe(400);
    expect(repo.matchingIds).not.toHaveBeenCalled();
  });

  it("returns at most the bulk limit and says when there were more", async () => {
    repo.matchingIds.mockReturnValue(
      Effect.succeed(Array.from({ length: 1001 }, (_, i) => `r${i}`)),
    );
    const res = await json(await ids.GET(get(`/api/receipts/ids?org=${ORG}&status=failed`)));
    expect(res.status).toBe(200);
    expect(res.body.ids).toHaveLength(1000);
    expect(res.body.truncated).toBe(true);
    expect(repo.matchingIds).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ status: "failed" }),
      1001,
      undefined,
    );
  });
});

describe("/api/receipts/export", () => {
  it("POST is 401, 403 cross-origin, 409 for another workspace and 400 for bad ids", async () => {
    state.scope = null;
    expect(
      (await exporter.POST(post("/api/receipts/export", { organizationId: ORG, ids: [A] }))).status,
    ).toBe(401);
    state.scope = owner;
    expect(
      (await exporter.POST(post("/api/receipts/export", { organizationId: ORG, ids: [A] }, {})))
        .status,
    ).toBe(403);
    expect(
      (await exporter.POST(post("/api/receipts/export", { organizationId: "org-2", ids: [A] })))
        .status,
    ).toBe(409);
    expect(
      (await exporter.POST(post("/api/receipts/export", { organizationId: ORG, ids: ["x"] })))
        .status,
    ).toBe(400);
    expect(repo.exportRows).not.toHaveBeenCalled();
  });

  it("refuses both exports while an admin is signed in as the user", async () => {
    state.scope = { ...owner, impersonatedBy: "admin-1" };
    expect((await exporter.GET(get("/api/receipts/export"))).status).toBe(403);
    expect(
      (await exporter.POST(post("/api/receipts/export", { organizationId: ORG, ids: [A] }))).status,
    ).toBe(403);
    expect(repo.exportRows).not.toHaveBeenCalled();
  });

  it("POST exports only the selected ids", async () => {
    repo.exportRows.mockReturnValue(Effect.succeed({ rows: [], leftOut: 2 }));
    const res = await exporter.POST(
      post("/api/receipts/export", { organizationId: ORG, ids: [A] }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(repo.exportRows).toHaveBeenCalledWith(owner, expect.objectContaining({ ids: [A] }), {
      limit: 5001,
      sort: undefined,
      includeUnread: undefined,
    });
    expect(res.headers.get("x-export-rows")).toBe("0");
    expect(res.headers.get("x-export-left-out")).toBe("2");
    expect([...new Uint8Array(await res.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("POST keeps receipts with no data for a selection made in a list of them", async () => {
    repo.exportRows.mockReturnValue(Effect.succeed({ rows: [], leftOut: 0 }));
    await exporter.POST(
      post("/api/receipts/export", { organizationId: ORG, ids: [A], includeUnread: true }),
    );
    expect(repo.exportRows).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ ids: [A] }),
      expect.objectContaining({ includeUnread: true }),
    );
  });

  it("History, delete all and export read one search the same way", async () => {
    const query = "q=1%2C180.50&category=Meals&from=2026-01-01";
    repo.exportRows.mockReturnValue(Effect.succeed({ rows: [], leftOut: 0 }));
    repo.matchingIds.mockReturnValue(Effect.succeed([]));
    repo.removeMany.mockReturnValue(Effect.succeed({ kind: "changed", matched: 0 }));
    await exporter.GET(get(`/api/receipts/export?${query}`));
    await ids.GET(get(`/api/receipts/ids?org=${ORG}&${query}`));
    await remove.POST(
      post("/api/receipts/delete", { organizationId: ORG, filter: query, expected: 1 }),
    );
    const exported = repo.exportRows.mock.lastCall![1];
    expect(exported).toMatchObject({ q: "1,180.50", category: "Meals", from: "2026-01-01" });
    expect(repo.matchingIds.mock.lastCall![1]).toEqual(exported);
    expect(repo.removeMany.mock.lastCall![1].filters).toEqual(exported);
  });

  it("GET with ?org= from a selection is 409 for another workspace", async () => {
    expect((await exporter.GET(get("/api/receipts/export?org=org-2"))).status).toBe(409);
    repo.exportRows.mockReturnValue(Effect.succeed({ rows: [], leftOut: 0 }));
    expect((await exporter.GET(get(`/api/receipts/export?org=${ORG}`))).status).toBe(200);
  });

  it("answers 429 past the per-user limit on both methods, before reading any rows", async () => {
    limiter.allowed = false;
    for (const res of [
      await exporter.GET(get("/api/receipts/export")),
      await exporter.POST(post("/api/receipts/export", { organizationId: ORG, ids: [A] })),
    ]) {
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("30");
      expect((await res.json()).error).toMatch(/Too many exports/);
    }
    expect(limiter.calls).toEqual([
      ["export:user-1", 60_000, 10],
      ["export:user-1", 60_000, 10],
    ]);
    expect(repo.exportRows).not.toHaveBeenCalled();
  });
});
