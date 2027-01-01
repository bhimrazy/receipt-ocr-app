import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string }; session: Record<string, unknown> },
  scope: null as null | {
    organizationId: string;
    userId: string;
    role: string;
    impersonatedBy?: string;
  },
}));
const readFormData = vi.fn();
const getActiveScope = vi.hoisted(() => vi.fn());
const hitRateLimit = vi.hoisted(() => vi.fn());

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@receipt-ocr/core", async () => ({
  Ocr: (await import("effect")).Effect.succeed({ ready: (await import("effect")).Effect.void }),
  MAX_UPLOAD_BYTES: 10 * 1024 * 1024,
  sniffMediaType: () => "image/png",
  isUuidV4: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
  findUploadReplay: vi.fn(),
  hitRateLimit,
  ingestIdempotent: vi.fn(),
}));
vi.mock("@/lib/jobs", () => ({ drainJobs: vi.fn(), ROUTE_BUDGET_MS: 1, runJobNow: vi.fn() }));
// The mocked limiter returns its verdict as is.
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: async (verdict: unknown) => verdict } }));
vi.mock("@/lib/quota", () => ({ enforceUploadQuota: vi.fn() }));
vi.mock("@/lib/log", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/session", () => ({
  getSession: async () => state.session,
  getActiveScope,
}));
vi.mock("@/lib/http", async () => {
  const { NextResponse } = await import("next/server");
  return {
    crossOriginResponse: () => null,
    discardBody: (request: Request, response: Response) => {
      void request.body?.cancel();
      return response;
    },
    jsonError: (status: number, error: string, headers?: Record<string, string>) =>
      NextResponse.json({ error }, { status, headers }),
    readFormData,
    runRoute: vi.fn(),
    annotateCaller: vi.fn(),
    withRequestEvent:
      (_spec: unknown, handler: (r: Request, c: unknown, e: Record<string, unknown>) => unknown) =>
      (request: Request, context?: unknown) =>
        handler(request, context, { event: "test" }),
  };
});

const { POST } = await import("@/app/api/receipts/route");
const core = await import("@receipt-ocr/core");

/** A request whose body records whether anything pulled from it, and whether it was cancelled. */
function upload() {
  const body = { pulls: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      body.pulls++;
      controller.enqueue(new Uint8Array(1024));
    },
    cancel() {
      body.cancelled = true;
    },
  });
  const request = new Request("https://app.example/api/receipts", {
    method: "POST",
    body: stream,
    // @ts-expect-error Node's fetch needs this for a streamed body.
    duplex: "half",
  });
  return { request, body };
}

beforeEach(() => {
  readFormData.mockReset();
  hitRateLimit.mockReset();
  hitRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 60 });
  getActiveScope.mockReset();
  getActiveScope.mockImplementation(async () => state.scope);
  state.session = null;
  state.scope = null;
});

describe("POST /api/receipts before the body is read (audit L1)", () => {
  it("rejects a signed-out upload without reading the body, and cancels it", async () => {
    const { request, body } = upload();
    const res = await POST(request);
    expect(res.status).toBe(401);
    expect(getActiveScope).not.toHaveBeenCalled();
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
  });

  it("rejects an upload with no workspace without reading the body", async () => {
    state.session = { user: { id: "u1" }, session: {} };
    const { request, body } = upload();
    const res = await POST(request);
    expect(res.status).toBe(409);
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
  });

  it("refuses an upload while an admin is signed in as the user, without reading the body", async () => {
    state.session = { user: { id: "u1" }, session: { impersonatedBy: "admin-1" } };
    state.scope = { organizationId: "o1", userId: "u1", role: "owner", impersonatedBy: "admin-1" };
    const { request, body } = upload();
    const res = await POST(request);
    expect(res.status).toBe(403);
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
  });

  it("reads the body once the session and workspace are known", async () => {
    state.session = { user: { id: "u1" }, session: {} };
    state.scope = { organizationId: "o1", userId: "u1", role: "owner" };
    readFormData.mockResolvedValue(new Response(null, { status: 413 }));
    const { request } = upload();
    const res = await POST(request);
    expect(readFormData).toHaveBeenCalledOnce();
    expect(res.status).toBe(413);
  });
});

describe("POST /api/receipts per-user limit", () => {
  beforeEach(() => {
    state.session = { user: { id: "u1" }, session: {} };
    state.scope = { organizationId: "o1", userId: "u1", role: "owner" };
  });

  it("answers 429 with a wait the batch queue resumes from, without reading the body", async () => {
    hitRateLimit.mockReturnValue({ allowed: false, retryAfterSeconds: 42 });
    const { request, body } = upload();
    const res = await POST(request);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(await res.json()).toEqual({
      error: "Too many uploads at once. Wait a minute and try again.",
    });
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
    expect(hitRateLimit).toHaveBeenCalledWith("upload:u1", 60_000, 120);
  });

  it("does not count a replayed upload", async () => {
    const { runRoute } = await import("@/lib/http");
    vi.mocked(runRoute).mockResolvedValueOnce(new Response(null, { status: 200 }));
    const { request } = upload();
    request.headers.set("x-upload-id", "6f1c2b7e-3d4a-4e5f-8a9b-0c1d2e3f4a5b");
    expect((await POST(request)).status).toBe(200);
    expect(hitRateLimit).not.toHaveBeenCalled();
  });
});

describe("POST /api/receipts and the workspace the page showed", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    data.set("file", new File([new Uint8Array(4)], "r.png", { type: "image/png" }));
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };

  beforeEach(() => {
    state.session = { user: { id: "u1" }, session: {} };
    state.scope = { organizationId: "o1", userId: "u1", role: "owner" };
  });

  it("refuses an upload made for another workspace than the session's (409)", async () => {
    readFormData.mockResolvedValue(form({ organizationId: "o2", mode: "queued" }));
    const res = await POST(upload().request);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: expect.stringMatching(/switched workspace/),
      kind: "workspace",
    });
  });

  it("refuses from the header without reading the body", async () => {
    const { request, body } = upload();
    request.headers.set("x-workspace-id", "o2");
    const res = await POST(request);
    expect(res.status).toBe(409);
    expect((await res.json()).kind).toBe("workspace");
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
  });

  it("goes on when the workspace matches, or when none was sent", async () => {
    const { Effect } = await import("effect");
    const { enforceUploadQuota } = await import("@/lib/quota");
    vi.mocked(enforceUploadQuota).mockReturnValue(Effect.never as never);
    const { runRoute } = await import("@/lib/http");
    vi.mocked(runRoute).mockResolvedValue(new Response(null, { status: 202 }));
    readFormData.mockResolvedValueOnce(form({ organizationId: "o1", mode: "queued" }));
    expect((await POST(upload().request)).status).toBe(202);
    readFormData.mockResolvedValueOnce(form({ mode: "queued" }));
    expect((await POST(upload().request)).status).toBe(202);
  });
});

describe("POST /api/receipts with an upload id", () => {
  const id = "6f1c2b7e-3d4a-4e5f-8a9b-0c1d2e3f4a5b";
  const form = (mode: string) => {
    const data = new FormData();
    data.set("file", new File([new Uint8Array(4)], "r.png", { type: "image/png" }));
    data.set("mode", mode);
    return data;
  };
  const withId = (value: string) => {
    const made = upload();
    made.request.headers.set("x-upload-id", value);
    return made;
  };

  beforeEach(async () => {
    state.session = { user: { id: "u1" }, session: {} };
    state.scope = { organizationId: "o1", userId: "u1", role: "owner" };
    const { Effect } = await import("effect");
    const { runRoute } = await import("@/lib/http");
    vi.mocked(runRoute).mockImplementation(((
      program: never,
      onSuccess: (value: unknown) => Response,
    ) => Effect.runPromise(program).then(onSuccess)) as never);
    vi.mocked(core.findUploadReplay).mockReset();
    vi.mocked(core.ingestIdempotent).mockReset();
  });

  it("refuses an id that isn't a v4 UUID without reading the body", async () => {
    const { request, body } = withId("../../etc");
    const res = await POST(request);
    expect(res.status).toBe(400);
    expect(readFormData).not.toHaveBeenCalled();
    expect(body.cancelled).toBe(true);
  });

  it("answers a retry with 200 and the receipt, before the body is read or the quota and OCR checks", async () => {
    const { Effect } = await import("effect");
    const { enforceUploadQuota } = await import("@/lib/quota");
    let quotaChecks = 0;
    vi.mocked(enforceUploadQuota).mockReturnValue(
      Effect.sync(() => {
        quotaChecks++;
        return { plan: "free", limits: {} };
      }) as never,
    );
    vi.mocked(core.findUploadReplay).mockReturnValue(
      Effect.succeed({ replayed: true, receiptId: id, status: "completed" }) as never,
    );
    for (const mode of ["queued", "instant"]) {
      readFormData.mockResolvedValueOnce(form(mode));
      const { request, body } = withId(id);
      const res = await POST(request);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ receiptId: id, status: "completed" });
      expect(body.cancelled).toBe(true);
    }
    expect(readFormData).not.toHaveBeenCalled();
    expect(quotaChecks).toBe(0);
    expect(core.ingestIdempotent).not.toHaveBeenCalled();
  });

  it("reports a replay of a receipt still being read as processing", async () => {
    const { Effect } = await import("effect");
    vi.mocked(core.findUploadReplay).mockReturnValue(
      Effect.succeed({ replayed: true, receiptId: id, status: "processing" }) as never,
    );
    readFormData.mockResolvedValueOnce(form("queued"));
    const res = await POST(withId(id).request);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ receiptId: id, status: "processing" });
  });

  it("passes a free id on to ingest, and none for an old client", async () => {
    const { Effect } = await import("effect");
    const { enforceUploadQuota } = await import("@/lib/quota");
    vi.mocked(enforceUploadQuota).mockReturnValue(
      Effect.succeed({ plan: "free", limits: {} }) as never,
    );
    vi.mocked(core.findUploadReplay).mockReturnValue(Effect.succeed(null) as never);
    vi.mocked(core.ingestIdempotent).mockReturnValue(
      Effect.succeed({ replayed: false, receipt: { id }, jobId: "j1", timings: [] }) as never,
    );
    readFormData.mockResolvedValue(form("queued"));
    await POST(withId(id).request);
    expect(core.ingestIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({ receiptId: id }),
    );
    await POST(upload().request);
    expect(core.ingestIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({ receiptId: undefined }),
    );
  });

  it("tells ingest which uploads are part of a batch", async () => {
    const { Effect } = await import("effect");
    vi.mocked(core.findUploadReplay).mockReturnValue(Effect.succeed(null) as never);
    // A replay ends the request right after ingest, in either mode.
    vi.mocked(core.ingestIdempotent).mockReturnValue(
      Effect.succeed({ replayed: true, receiptId: id, status: "completed" }) as never,
    );
    const { enforceUploadQuota } = await import("@/lib/quota");
    vi.mocked(enforceUploadQuota).mockReturnValue(
      Effect.succeed({ plan: "free", limits: {} }) as never,
    );
    for (const [mode, batch] of [
      ["queued", true],
      ["instant", false],
    ] as const) {
      readFormData.mockResolvedValueOnce(form(mode));
      await POST(withId(id).request);
      expect(core.ingestIdempotent).toHaveBeenLastCalledWith(expect.objectContaining({ batch }));
    }
  });
});
