import { describe, expect, it, vi } from "vitest";

const runRoute = vi.fn();
const after = vi.hoisted(() => vi.fn((task: () => unknown) => void task()));
const kickJob = vi.hoisted(() => vi.fn());
const repoStatus = vi.hoisted(() => vi.fn());
const repoGet = vi.hoisted(() => vi.fn());
const repoWrite = vi.hoisted(() => ({
  setReviewed: vi.fn(),
  update: vi.fn(),
  nextToReview: vi.fn(),
  setDuplicateDismissed: vi.fn(),
}));

vi.mock("@receipt-ocr/core", async () => ({
  deleteReceipt: vi.fn(),
  JobQueue: {},
  parseReceiptPatch: (await import("../../../../../../../packages/core/src/receipt-patch"))
    .parseReceiptPatch,
  ReceiptRepo: (await import("effect")).Effect.succeed({
    status: repoStatus,
    get: repoGet,
    ...repoWrite,
  }),
}));
vi.mock("next/server", () => ({
  after,
  NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
}));
vi.mock("@/lib/jobs", () => ({ kickJob }));
const refuseOverLimit = vi.hoisted(() => vi.fn(async (): Promise<Response | null> => null));
vi.mock("@/lib/user-rate-limit", () => ({ refuseOverLimit }));
const scope = vi.hoisted(() => ({
  impersonatedBy: undefined as string | undefined,
}));
vi.mock("@/lib/confirm-delete", () => ({ confirmedDelete: vi.fn() }));
vi.mock("@/lib/session", () => ({
  getSession: async () => ({ session: { id: "s1" }, user: { id: "u1" } }),
  getActiveScope: async () => ({
    userId: "u1",
    organizationId: "o1",
    role: "owner",
    ...(scope.impersonatedBy ? { impersonatedBy: scope.impersonatedBy } : {}),
  }),
}));
vi.mock("@/lib/http", () => ({
  annotateCaller: vi.fn(),
  crossOriginResponse: () => null,
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  runRoute,
  withRequestEvent:
    (_spec: unknown, handler: (r: Request, c: unknown, e: Record<string, unknown>) => unknown) =>
    (request: Request, context?: unknown) =>
      handler(request, context, { event: "test" }),
}));

const { DELETE, GET, PATCH } = await import("@/app/api/receipts/[id]/route");

const patch = (body: BodyInit, headers?: HeadersInit) =>
  PATCH(new Request("http://localhost/api/receipts/r1", { method: "PATCH", body, headers }), {
    params: Promise.resolve({ id: "r1" }),
  });

describe("PATCH /api/receipts/[id] body", () => {
  it("takes a full list of long lines, and refuses a body over 512 KB with 413 before reading it all", async () => {
    runRoute.mockImplementationOnce(
      async (_effect: unknown, onSuccess: (saved: object) => Response) => onSuccess({}),
    );
    const line = { name: "क".repeat(300), quantity: "1", unitPrice: null, totalPrice: "1" };
    const items = Array.from({ length: 300 }, () => ({ id: crypto.randomUUID(), ...line }));
    const full = JSON.stringify({ items, version: "2027-01-01T00:00:00.000Z" });
    expect((await patch(full)).status).toBe(200);
    runRoute.mockClear();
    const big = JSON.stringify({ merchant: "x".repeat(513 * 1024) });
    const res = await patch(big, { "content-length": String(big.length) });
    expect(res.status).toBe(413);
    expect(runRoute).not.toHaveBeenCalled();
  });

  it("rejects malformed and non-object JSON with 400", async () => {
    expect((await patch("{nope")).status).toBe(400);
    expect((await patch("[1]")).status).toBe(400);
  });

  it("accepts reviewed only as a boolean, sent on its own", async () => {
    expect((await patch(JSON.stringify({ reviewed: "yes" }))).status).toBe(400);
    expect((await patch(JSON.stringify({ reviewed: true, merchant: "x" }))).status).toBe(400);
    expect(runRoute).not.toHaveBeenCalled();
  });

  it("refuses a field it can't read with 400 and the field's problem, saving nothing", async () => {
    runRoute.mockClear();
    for (const [body, error] of [
      [{ total: "12.50abc" }, "Total must be an amount, like 12.50."],
      [{ currency: "EURO" }, "Currency must be a 3-letter code, like USD."],
      [{ confidence: 1 }, "Unknown field: confidence"],
      [{ items: [] }, "Send version, the receipt's updatedAt, with items."],
    ] as const) {
      const res = await patch(JSON.stringify(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
    expect(runRoute).not.toHaveBeenCalled();
  });

  it("saves a decimal-comma amount", async () => {
    runRoute.mockImplementationOnce(
      async (_effect: unknown, onSuccess: (saved: object) => Response) => onSuccess({}),
    );
    expect((await patch(JSON.stringify({ total: "12,50", discount: "1,00" }))).status).toBe(200);
    expect(runRoute).toHaveBeenCalledOnce();
    runRoute.mockClear();
  });

  it("refuses a save past the minute's limit, without counting reviews", async () => {
    refuseOverLimit.mockClear();
    refuseOverLimit.mockResolvedValueOnce(Response.json({ error: "slow" }, { status: 429 }));
    expect((await patch(JSON.stringify({ total: "1" }))).status).toBe(429);
    expect(refuseOverLimit).toHaveBeenCalledWith(
      "receipt-save:u1",
      60,
      expect.any(String),
      expect.anything(),
    );
    expect(runRoute).not.toHaveBeenCalled();
    runRoute.mockImplementationOnce(async () => Response.json({}));
    await patch(JSON.stringify({ reviewed: true }));
    expect(refuseOverLimit).toHaveBeenCalledOnce();
    runRoute.mockClear();
  });

  it("maps a review the repository refuses to 404", async () => {
    runRoute.mockImplementationOnce(
      async (_effect: unknown, onSuccess: (saved: null) => Response) => onSuccess(null),
    );
    expect((await patch(JSON.stringify({ reviewed: false }))).status).toBe(404);
    expect(runRoute).toHaveBeenCalledOnce();
  });
});

describe("PATCH /api/receipts/[id] answers the next receipt to review", async () => {
  const { Effect } = await import("effect");
  const send = async (body: unknown) => {
    runRoute.mockImplementationOnce(
      async (
        effect: import("effect").Effect.Effect<unknown>,
        onSuccess: (v: unknown) => Response,
      ) => onSuccess(await Effect.runPromise(effect)),
    );
    const res = await patch(JSON.stringify(body));
    return { status: res.status, body: await res.json() };
  };
  const { setReviewed, update, nextToReview, setDuplicateDismissed } = repoWrite;
  /** The version after the save, which the next save from the same form sends. */
  const SAVED = "2027-01-01T00:00:05.000Z";

  it("after a review and after a correction, for the caller's scope", async () => {
    setReviewed.mockReturnValue(Effect.succeed(true));
    update.mockReturnValue(Effect.succeed(new Date(SAVED)));
    nextToReview.mockReturnValue(Effect.succeed("r2"));
    expect((await send({ reviewed: true })).body).toEqual({ ok: true, next: "r2" });
    expect((await send({ total: "4.00" })).body).toEqual({
      ok: true,
      version: SAVED,
      next: "r2",
    });
    expect(nextToReview).toHaveBeenLastCalledWith(
      "r1",
      expect.objectContaining({ organizationId: "o1", userId: "u1" }),
    );
    nextToReview.mockReturnValue(Effect.succeed(null));
    expect((await send({ reviewed: true })).body).toEqual({ ok: true, next: null });
  });

  it("hands the lines and the version to the repository", async () => {
    update.mockReturnValue(Effect.succeed(new Date(SAVED)));
    nextToReview.mockReturnValue(Effect.succeed(null));
    const version = "2027-01-01T00:00:00.000Z";
    const item = { id: "i1", name: "Tea", quantity: "2", unitPrice: null, totalPrice: "4" };
    expect((await send({ items: [item], version })).body).toEqual({
      ok: true,
      version: SAVED,
      next: null,
    });
    expect(update).toHaveBeenLastCalledWith(
      "r1",
      expect.anything(),
      {},
      { items: [{ ...item, quantity: 2, totalPrice: "4.00" }], version: new Date(version) },
    );
  });

  it("after Not a duplicate", async () => {
    setDuplicateDismissed.mockReturnValue(Effect.succeed(true));
    nextToReview.mockReturnValue(Effect.succeed("r2"));
    expect((await send({ duplicate: false })).body).toEqual({ ok: true, next: "r2" });
    expect(setDuplicateDismissed).toHaveBeenLastCalledWith("r1", expect.anything(), true);
  });

  it("not after an undo or a save that was refused", async () => {
    nextToReview.mockClear();
    setDuplicateDismissed.mockReturnValue(Effect.succeed(true));
    expect((await send({ duplicate: true })).body).toEqual({ ok: true });
    setDuplicateDismissed.mockReturnValue(Effect.succeed(false));
    expect((await send({ duplicate: false })).status).toBe(404);
    setReviewed.mockReturnValue(Effect.succeed(true));
    expect((await send({ reviewed: false })).body).toEqual({ ok: true });
    update.mockReturnValue(Effect.succeed(null));
    expect((await send({ total: "4.00" })).status).toBe(404);
    expect(nextToReview).not.toHaveBeenCalled();
  });

  it("still succeeds when the next one can't be read", async () => {
    setReviewed.mockReturnValue(Effect.succeed(true));
    nextToReview.mockReturnValue(Effect.fail(new Error("db")));
    expect(await send({ reviewed: true })).toEqual({ status: 200, body: { ok: true } });
  });
});

describe("DELETE /api/receipts/[id]", () => {
  const breakdown = { failed: 0, needsReview: 0, recent: 1 };
  const remove = () =>
    DELETE(new Request("http://localhost/api/receipts/r1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "r1" }),
    });

  it("starts the job that deletes the stored file after the response", async () => {
    runRoute.mockImplementationOnce(
      async (_effect: unknown, onSuccess: (result: object) => Response) =>
        onSuccess({ jobId: "job-1", breakdown }),
    );
    expect((await remove()).status).toBe(200);
    expect(after).toHaveBeenCalledOnce();
    expect(kickJob).toHaveBeenCalledWith("job-1", expect.objectContaining({ trigger: "delete" }));
  });

  it("starts nothing when the receipt had no stored file", async () => {
    after.mockClear();
    kickJob.mockClear();
    runRoute.mockImplementationOnce(
      async (_effect: unknown, onSuccess: (result: object) => Response) =>
        onSuccess({ jobId: null, breakdown }),
    );
    expect((await remove()).status).toBe(200);
    expect(after).not.toHaveBeenCalled();
    expect(kickJob).not.toHaveBeenCalled();
  });
});

describe("GET /api/receipts/[id] (the poll)", () => {
  const poll = () =>
    GET(new Request("http://localhost/api/receipts/r1"), { params: Promise.resolve({ id: "r1" }) });
  const row = {
    id: "r1",
    status: "completed",
    merchant: "Cafe",
    total: "4.00",
    errorMessage: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  it("reads the narrow status with the caller's scope and answers the same six fields", async () => {
    repoStatus.mockReturnValueOnce((await import("effect")).Effect.succeed(row));
    runRoute.mockImplementationOnce(
      async (
        effect: import("effect").Effect.Effect<unknown>,
        onSuccess: (v: unknown) => Response,
      ) => onSuccess(await (await import("effect")).Effect.runPromise(effect)),
    );
    const res = await poll();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(row);
    expect(repoStatus).toHaveBeenCalledWith("r1", {
      userId: "u1",
      organizationId: "o1",
      role: "owner",
    });
    expect(repoGet).not.toHaveBeenCalled();
  });

  it("answers 404 for a receipt outside the workspace, as before", async () => {
    repoStatus.mockReturnValueOnce((await import("effect")).Effect.succeed(null));
    runRoute.mockImplementationOnce(
      async (
        effect: import("effect").Effect.Effect<unknown>,
        onSuccess: (v: unknown) => Response,
      ) => onSuccess(await (await import("effect")).Effect.runPromise(effect)),
    );
    const res = await poll();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Receipt not found" });
  });
});

describe("while an admin is signed in as the user", () => {
  it("refuses edits and deletes before reaching the repository, and still answers the poll", async () => {
    scope.impersonatedBy = "admin-1";
    runRoute.mockClear();
    try {
      expect((await patch(JSON.stringify({ merchant: "Cafe" }))).status).toBe(403);
      const removed = await DELETE(
        new Request("http://localhost/api/receipts/r1", { method: "DELETE" }),
        { params: Promise.resolve({ id: "r1" }) },
      );
      expect(removed.status).toBe(403);
      expect(runRoute).not.toHaveBeenCalled();
      runRoute.mockImplementationOnce(async () => Response.json({}));
      const poll = await GET(new Request("http://localhost/api/receipts/r1"), {
        params: Promise.resolve({ id: "r1" }),
      });
      expect(poll.status).toBe(200);
    } finally {
      scope.impersonatedBy = undefined;
    }
  });
});
