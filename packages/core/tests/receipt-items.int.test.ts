/** Saving edited line items through `ReceiptRepo.update`, against real Postgres. Skipped unless INTEGRATION=1. */
import { FIXTURE_RECEIPTS } from "@receipt-ocr/ai";
import { eq, receiptItems, receipts, sql, user } from "@receipt-ocr/db";
import { Cause, Effect, Exit, ManagedRuntime } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { parseReceiptPatch, type ReceiptSave } from "../src/receipt-patch";
import { REPEATED_ITEMS_LIMIT } from "../src/review-reasons";
import { ReceiptRepo, type ReceiptScope } from "../src/repository";
import { Db } from "../src/services";
import { withWideEvent, type WideEvent } from "../src/telemetry";
import { ensurePersonalWorkspace } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));
const repo = <A, E>(f: (r: typeof ReceiptRepo.Service) => Effect.Effect<A, E>) =>
  run(Effect.flatMap(ReceiptRepo, f));

const tag = `items-${Date.now()}`;

async function createUser(name: string): Promise<ReceiptScope> {
  const id = `${tag}-${name}`;
  await db((d) =>
    d.insert(user).values({ id, name, email: `${id}@example.com`, emailVerified: true }),
  );
  const organizationId = await run(
    ensurePersonalWorkspace({ id, name, email: `${id}@example.com` }),
  );
  if (!organizationId) throw new Error("no workspace");
  return { userId: id, organizationId, role: "owner" };
}

const LINES = [
  { name: "Mustard oil", quantity: 2, unitPrice: 345, totalPrice: 790, confidence: 0.62 },
  { name: " आलु ", quantity: 1.25, unitPrice: 80, totalPrice: 100, confidence: 0.91 },
  { name: "Discount", quantity: 1, unitPrice: -50, totalPrice: -50, confidence: 1 },
];

/** A receipt the reader completed with `lines`; its total only adds up once the oil is 690. */
async function read(scope: ReceiptScope, lines = LINES, total = 740) {
  const [row] = await db((d) =>
    d
      .insert(receipts)
      .values({
        organizationId: scope.organizationId,
        userId: scope.userId,
        status: "processing",
        attempts: 1,
      })
      .returning({ id: receipts.id }),
  );
  const reply = {
    ...FIXTURE_RECEIPTS[0]!,
    subtotal: null,
    tax: null,
    tip: null,
    discount: null,
    serviceCharge: null,
    total,
    items: lines,
  };
  await repo((r) => r.complete(row!.id, scope, 1, reply, "fixture", []));
  return row!.id;
}

const load = async (id: string, scope: ReceiptScope) => (await repo((r) => r.get(id, scope)))!;
type Loaded = Awaited<ReturnType<typeof load>>;

/** The lines as the form sends them back: text, and no confidence. */
const typed = (receipt: Loaded) =>
  receipt.items.map(({ id, name, quantity, unitPrice, totalPrice }) => ({
    id,
    name,
    quantity: String(quantity),
    unitPrice,
    totalPrice,
  }));

/** What the PATCH route passes on. */
function saved(receipt: Loaded, items: unknown[]): ReceiptSave {
  const parsed = parseReceiptPatch({ items, version: receipt.updatedAt.toISOString() });
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed;
}

async function save(id: string, scope: ReceiptScope, sent: ReceiptSave, patch = {}) {
  const event: WideEvent = { event: "receipt.update", unit: "request" };
  const exit = await runtime.runPromiseExit(
    Effect.flatMap(ReceiptRepo, (r) => r.update(id, scope, patch, sent)).pipe(withWideEvent(event)),
  );
  return {
    result: Exit.isSuccess(exit) ? exit.value : Cause.squash(exit.cause),
    edit: event.receipt_edit,
  };
}

describe.skipIf(!enabled)("saving line items", () => {
  let a: ReceiptScope;
  let b: ReceiptScope;

  beforeAll(async () => {
    a = await createUser("a");
    b = await createUser("b");
  });
  afterAll(() => runtime.dispose());

  it("replaces the list: corrects, removes and adds lines, and rechecks the totals", async () => {
    const id = await read(a);
    const before = await load(id, a);
    expect(before.reviewReasons).toContain("totals_mismatch");
    const [oil, potato] = typed(before);
    const { result, edit } = await save(
      id,
      a,
      saved(before, [
        potato,
        { ...oil, totalPrice: "690" },
        { name: "Bag", quantity: "", unitPrice: "", totalPrice: "−50.00" },
      ]),
    );
    const after = await load(id, a);
    expect(result).toEqual(after.updatedAt);
    expect(after.items).toMatchObject([
      { id: potato!.id, name: " आलु ", quantity: 1.25, confidence: before.items[1]!.confidence },
      { id: oil!.id, confidence: null, needsCheck: false },
      { name: "Bag", quantity: 1, unitPrice: null, confidence: null },
    ]);
    expect(after.items.map((item) => Number(item.totalPrice))).toEqual([100, 690, -50]);
    expect(after.items.map((item) => item.position)).toEqual([0, 1, 2]);
    expect(after.reviewReasons).not.toContain("totals_mismatch");
    expect(after.reviewedBy).toBe(a.userId);
    expect(edit).toEqual({
      totals_mismatch_before: true,
      totals_mismatch_after: false,
      lines_mismatch_before: undefined,
      lines_mismatch_after: undefined,
      lines_total: 3,
      lines_changed: 1,
      lines_added: 1,
      lines_removed: 1,
      lines_name: 0,
      lines_quantity: 0,
      lines_unit_price: 0,
      lines_amount: 1,
    });
    // What the model read stays as it was.
    const [raw] = await db((d) =>
      d.select({ json: receipts.rawJson }).from(receipts).where(eq(receipts.id, id)),
    );
    expect(raw?.json).toMatchObject({ items: LINES });

    // A second save from the same form, with the version the first one answered.
    const again = { ...after, updatedAt: result as Date };
    expect((await save(id, a, saved(again, []))).result).toBeInstanceOf(Date);
    expect((await load(id, a)).items).toEqual([]);
  });

  it("takes back a full receipt as the reader stored it, changing nothing", async () => {
    const lines = Array.from({ length: 300 }, (_, i) => ({
      name: "क".repeat(299) + (i % 2),
      quantity: 0.001 + i / 7,
      unitPrice: 1.005 * i,
      totalPrice: i === 0 ? -9_999_999_999.99 : i / 3,
      confidence: 0.5,
    }));
    const id = await read(a, lines);
    const before = await load(id, a);
    const { result, edit } = await save(id, a, saved(before, typed(before)));
    expect(result).toBeInstanceOf(Date);
    expect(edit).not.toHaveProperty("lines_total");
    expect((await load(id, a)).items).toEqual(before.items);
  });

  it("refuses a save on a receipt someone changed since, fields included", async () => {
    const id = await read(a);
    const opened = await load(id, a);
    expect((await save(id, a, {}, { merchant: "Renamed" })).result).toBeInstanceOf(Date);
    const conflict = { _tag: "Conflict", kind: "changed" };
    const items = await save(id, a, saved(opened, []));
    expect(items.result).toMatchObject(conflict);
    expect(items.edit).toBeUndefined();
    const fields = await save(id, a, { version: opened.updatedAt }, { merchant: "Mine" });
    expect(fields.result).toMatchObject(conflict);
    const now = await load(id, a);
    expect([now.merchant, now.items]).toEqual(["Renamed", opened.items]);
  });

  it("lets one of two saves at once through, whole", async () => {
    const id = await read(a);
    const opened = await load(id, a);
    const results = await Promise.all(
      ["First", "Second"].map((name) =>
        save(
          id,
          a,
          saved(opened, [
            { name, quantity: "1", unitPrice: null, totalPrice: "1" },
            { name, quantity: "1", unitPrice: null, totalPrice: "2" },
          ]),
        ),
      ),
    );
    const won = results.findIndex(({ result }) => result instanceof Date);
    expect(results[1 - won]?.result).toMatchObject({ _tag: "Conflict", kind: "changed" });
    const name = ["First", "Second"][won];
    expect((await load(id, a)).items.map((item) => item.name)).toEqual([name, name]);
  });

  it("makes a new line of an id from another receipt or workspace, leaving the original alone", async () => {
    const mine = await load(await read(a), a);
    const other = await load(await read(a), a);
    const theirs = await load(await read(b), b);
    const borrowed = [other.items[0]!.id, theirs.items[0]!.id];
    const items = borrowed.map((id) => ({
      id,
      name: "Borrowed",
      quantity: "1",
      unitPrice: null,
      totalPrice: "1",
    }));
    expect((await save(mine.id, a, saved(mine, items))).result).toBeInstanceOf(Date);
    const ids = (await load(mine.id, a)).items.map((item) => item.id);
    expect(ids).toHaveLength(2);
    for (const id of borrowed) expect(ids).not.toContain(id);
    expect((await load(other.id, a)).items).toEqual(other.items);
    expect((await load(theirs.id, b)).items).toEqual(theirs.items);
  });

  it("adds the reasons an edit causes, and keeps the ones lines can't change", async () => {
    const id = await read(a, LINES, 840);
    await db((d) =>
      d
        .update(receipts)
        // Postgres keeps microseconds here; the version a page loads doesn't.
        .set({ reviewReasons: ["possible_duplicate"], updatedAt: sql`now()` })
        .where(eq(receipts.id, id)),
    );
    const before = await load(id, a);
    const repeated = Array.from({ length: REPEATED_ITEMS_LIMIT }, () => ({
      name: "Tea",
      quantity: "1",
      unitPrice: null,
      totalPrice: "20",
    }));
    const { edit } = await save(id, a, saved(before, repeated));
    const after = await load(id, a);
    expect(after.reviewReasons.sort()).toEqual([
      "possible_duplicate",
      "repeated_items",
      "totals_mismatch",
    ]);
    expect(edit).toMatchObject({ totals_mismatch_before: false, totals_mismatch_after: true });

    // Once the subtotal matches the total, only the lines' own check still sees them.
    const fields = await save(id, a, { version: after.updatedAt }, { subtotal: "840.00" });
    expect(fields.edit).toMatchObject({ totals_mismatch_after: false, lines_mismatch_after: true });
  });

  it("lets a member save lines on their own upload", async () => {
    const member = { ...b, organizationId: a.organizationId, role: "member" };
    const receipt = await load(await read(member), member);
    expect((await save(receipt.id, member, saved(receipt, []))).result).toBeInstanceOf(Date);
    expect((await load(receipt.id, member)).items).toEqual([]);
  });

  it("finds nothing to save for a member who didn't upload it, or for another workspace", async () => {
    const receipt = await load(await read(a), a);
    const member = { ...b, organizationId: a.organizationId, role: "member" };
    for (const scope of [member, b]) {
      expect((await save(receipt.id, scope, saved(receipt, []))).result).toBeNull();
    }
    expect((await load(receipt.id, a)).items).toEqual(receipt.items);
  });

  it("refuses lines on a receipt that failed to read, since trying again would overwrite them", async () => {
    const id = await read(a);
    for (const state of [
      { status: "failed" as const },
      // A read that died: past the stale limit it counts as failed.
      { status: "processing" as const, updatedAt: new Date(Date.now() - 86_400_000) },
    ]) {
      await db((d) => d.update(receipts).set(state).where(eq(receipts.id, id)));
      const { result } = await save(id, a, saved(await load(id, a), []));
      expect(result).toMatchObject({ message: expect.stringContaining("once the receipt") });
    }
    const kept = await db((d) =>
      d.select().from(receiptItems).where(eq(receiptItems.receiptId, id)),
    );
    expect(kept).toHaveLength(LINES.length);
  });
});
