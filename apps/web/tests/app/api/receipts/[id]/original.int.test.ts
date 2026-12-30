/**
 * POST /api/receipts/[id]/original through the real route, core, Postgres and S3: what each
 * caller is answered, and that its event names no file, key or person. The rules themselves are in
 * packages/core/tests/originals.int.test.ts. Skipped unless INTEGRATION=1.
 */
import { ORIGINALS_PREFIX } from "@receipt-ocr/storage";
import {
  appSettings,
  createDb,
  eq,
  organization,
  receiptOriginals,
  receipts,
  user,
} from "@receipt-ocr/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const tag = `int-original-${Date.now()}`;
const email = `${tag}@example.com`;
type Scope = { organizationId: string; userId: string; role: string; impersonatedBy?: string };
const state = vi.hoisted(() => ({ scope: null as null | Scope }));

vi.mock("@/lib/session", () => ({ getActiveScope: async () => state.scope }));

const JPEG = new Uint8Array([
  ...[0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x06, 0x40, 0x04, 0xb0, 0x01, 0x01, 0x11, 0x00],
  ...[0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, ...new Uint8Array(100)],
  ...[0xff, 0xd9],
]);
const EDIT = {
  corners: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 0.9 },
    { x: 0, y: 0.9 },
  ],
  rotation: 180,
  filter: "bw",
  cropSource: "automatic",
  seen: false,
};

describe.skipIf(!enabled)("POST /api/receipts/[id]/original", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let owner: Scope;

  const setKeep = async (keep: string) => {
    const { Settings } = await import("@receipt-ocr/core");
    const { Effect } = await import("effect");
    const { runtime } = await import("@/lib/runtime");
    await runtime.runPromise(
      Effect.flatMap(Settings, (s) => s.save("originals", { keep }, { actor: { id: tag, email } })),
    );
  };
  const newReceipt = async () => {
    const [row] = await db
      .insert(receipts)
      .values({ organizationId: owner.organizationId, userId: tag, status: "completed" })
      .returning({ id: receipts.id });
    return row!.id;
  };
  async function post(
    id: string,
    {
      body = JPEG,
      edit = JSON.stringify(EDIT),
      headers = {},
    }: { body?: Uint8Array<ArrayBuffer>; edit?: string; headers?: Record<string, string> } = {},
  ) {
    const { POST } = await import("@/app/api/receipts/[id]/original/route");
    const form = new FormData();
    form.set("file", new File([body], "Jane Doe.jpg", { type: "image/jpeg" }));
    form.set("edit", edit);
    // Read first: cancelling a FormData body that is still being written rejects in Node.
    const sent = new Response(form);
    const response = await POST(
      new Request(`${process.env.BETTER_AUTH_URL}/api/receipts/${id}/original`, {
        method: "POST",
        headers: {
          origin: new URL(process.env.BETTER_AUTH_URL ?? "").origin,
          "content-type": sent.headers.get("content-type") ?? "",
          ...headers,
        },
        body: await sent.arrayBuffer(),
      }),
      { params: Promise.resolve({ id }) },
    );
    return response.status;
  }
  const originals = (id: string) =>
    db.select().from(receiptOriginals).where(eq(receiptOriginals.receiptId, id));

  beforeAll(async () => {
    const { ensurePersonalWorkspace } = await import("@receipt-ocr/core");
    const { runtime } = await import("@/lib/runtime");
    await db.insert(user).values({ id: tag, name: "Jane Doe", email, emailVerified: true });
    const organizationId = await runtime.runPromise(
      ensurePersonalWorkspace({ id: tag, name: "Jane Doe", email }),
    );
    if (!organizationId) throw new Error("no workspace");
    owner = { organizationId, userId: tag, role: "owner" };
    state.scope = owner;
    await setKeep("everyone");
  });

  afterAll(async () => {
    const { purgeReceiptFiles } = await import("@receipt-ocr/core");
    const { runtime } = await import("@/lib/runtime");
    await runtime.runPromise(purgeReceiptFiles({ organizationId: owner.organizationId }));
    await db.delete(receiptOriginals);
    await db.delete(appSettings).where(eq(appSettings.key, "originals"));
    await db.delete(organization).where(eq(organization.id, owner.organizationId));
    await db.delete(user).where(eq(user.id, tag));
  });

  it("answers 201 once and 204 for a repeat, logging sizes and the edit but nothing that names anyone", async () => {
    const id = await newReceipt();
    const lines: string[] = [];
    const info = vi.spyOn(console, "info").mockImplementation((line) => lines.push(String(line)));
    expect(await post(id)).toBe(201);
    expect(await post(id)).toBe(204);
    info.mockRestore();

    const [row] = await originals(id);
    expect(row).toMatchObject({ width: 1200, height: 1600, bytes: JPEG.length, ...EDIT });
    const events = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events.map((e) => [e.event, e.outcome])).toEqual([
      ["receipt.original", "kept"],
      ["receipt.original", "exists"],
    ]);
    expect(events[0]).toMatchObject({
      route: "/api/receipts/[id]/original",
      receipt_id: id,
      file: { size_bytes: JPEG.length, media_type: "image/jpeg" },
      original: { rotation: 180, filter: "bw" },
    });
    expect(events[0]).not.toHaveProperty("dropped_fields");
    for (const value of [email, "Jane", ORIGINALS_PREFIX]) {
      expect(lines.join("\n")).not.toContain(value);
    }
  });

  it("refuses a caller who may not add it, whatever the browser believes", async () => {
    const id = await newReceipt();
    expect(await post(id, { headers: { origin: "https://elsewhere.example" } })).toBe(403);
    expect(await post(id, { headers: { "x-workspace-id": "another" } })).toBe(409);
    for (const [scope, status] of [
      [null, 401],
      [{ ...owner, impersonatedBy: "admin" }, 403],
      [{ ...owner, userId: "someone-else" }, 404],
      [{ ...owner, organizationId: "elsewhere" }, 404],
    ] as const) {
      state.scope = scope;
      expect(await post(id)).toBe(status);
    }
    state.scope = owner;
    await setKeep("off");
    expect(await post(id)).toBe(403);
    await setKeep("everyone");
    expect(await originals(id)).toEqual([]);
  });

  it("refuses what isn't a JPEG, is too large, or comes with an edit it can't read", async () => {
    const id = await newReceipt();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(await post(id, { body: png })).toBe(400);
    expect(await post(id, { body: new Uint8Array(4 * 1024 * 1024) })).toBe(413);
    const wrong = [{ rotation: 45 }, { cropSource: "someone" }, { seen: "yes" }].map((part) =>
      JSON.stringify({ ...EDIT, ...part }),
    );
    for (const edit of ["", "{", ...wrong, "x".repeat(2000)]) {
      expect(await post(id, { edit })).toBe(400);
    }
    expect(await originals(id)).toEqual([]);
  });

  it("limits how many a user sends a minute", async () => {
    const id = await newReceipt();
    const { hitRateLimit } = await import("@receipt-ocr/core");
    const { runtime } = await import("@/lib/runtime");
    for (let i = 0; i < 60; i++) {
      await runtime.runPromise(hitRateLimit(`original:${tag}`, 60_000, 60));
    }
    expect(await post(id)).toBe(429);
    expect(await originals(id)).toEqual([]);
  });
});
