import { beforeEach, describe, expect, it, vi } from "vitest";

const emit = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn<(request: Request) => Promise<Response>>());
vi.mock("@/lib/env", () => ({ authEnv: { betterAuthUrl: "https://app.example", ipAddress: {} } }));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logger: { emit, error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/auth", () => ({ auth: {}, authEnabled: true }));
// Better Auth answers callbacks, verification and resets with redirects, failures included.
vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({
    GET: async () => new Response(null, { status: 302, headers: { location: "/sign-in?error=x" } }),
    POST: post,
  }),
}));

const { GET, POST } = await import("@/app/api/auth/[...all]/route");

beforeEach(() => {
  emit.mockReset();
  post.mockReset().mockImplementation(async () => new Response(null, { status: 429 }));
});

async function routineOf(path: string) {
  await GET(new Request(`https://app.example${path}`));
  expect(emit).toHaveBeenCalledTimes(1);
  const [event, options] = emit.mock.calls[0]!;
  emit.mockReset();
  return { event, routine: options.routine };
}

describe("GET /api/auth/[...all] sampling", () => {
  it("never samples OAuth callbacks, email verification or password resets", async () => {
    for (const path of [
      "/api/auth/callback/google?code=c&state=s",
      "/api/auth/verify-email?token=t",
      "/api/auth/reset-password/tok?callbackURL=/reset-password",
    ]) {
      const { event, routine } = await routineOf(path);
      expect(routine, path).toBe(false);
      expect(event).toMatchObject({ event: "auth.request", status_code: 302 });
      expect(JSON.stringify(event)).not.toMatch(/tok|code=|token=/);
    }
  });

  it("never samples a rate-limited sign-in, sign-up or password reset", async () => {
    for (const path of [
      "/api/auth/sign-in/email",
      "/api/auth/sign-up/email",
      "/api/auth/forget-password",
    ]) {
      await POST(new Request(`https://app.example${path}`, { method: "POST" }));
      const [event, options] = emit.mock.calls[0]!;
      emit.mockReset();
      expect(event, path).toMatchObject({ status_code: 429 });
      expect(options.routine, path).toBe(false);
    }
  });

  it("samples session reads", async () => {
    expect((await routineOf("/api/auth/get-session")).routine).toBe(true);
  });
});

describe("POST /api/auth/[...all] body limit", () => {
  const url = "https://app.example/api/auth/sign-in/email";
  const json = { "content-type": "application/json" };

  it("passes a normal request through unchanged", async () => {
    let seen: unknown;
    post.mockImplementation(async (request) => {
      seen = [request.method, request.url, request.headers.get("cookie"), await request.json()];
      return new Response(null, { status: 200 });
    });
    const body = { email: "a@example.com", password: "p\u00e4ss" };
    const headers = { ...json, cookie: "c=1" };
    const response = await POST(
      new Request(url, { method: "POST", headers, body: JSON.stringify(body) }),
    );
    expect(response.status).toBe(200);
    expect(seen).toEqual(["POST", url, "c=1", body]);
  });

  it("keeps an empty body empty", async () => {
    await POST(new Request(url, { method: "POST" }));
    expect(post.mock.calls[0]![0].body).toBeNull();
  });

  it("refuses a declared oversized body without reading it", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: { ...json, "content-length": String(64 * 1024 + 1) },
      body: "{}",
    });
    expect((await POST(request)).status).toBe(413);
    expect(request.bodyUsed).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("stops reading an undeclared oversized body", async () => {
    let chunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1;
        controller.enqueue(new Uint8Array(16 * 1024));
      },
    });
    const init = { method: "POST", headers: json, body, duplex: "half" };
    expect((await POST(new Request(url, init as RequestInit))).status).toBe(413);
    expect(chunks).toBeLessThan(10);
    expect(post).not.toHaveBeenCalled();
  });
});
