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

const tag = `nul-${Date.now()}`;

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

describe.skipIf(!enabled)("temporary: a NUL in the merchant", () => {
  it("is refused by Postgres, which the route answers with a 500", async () => {
    const scope = await createUser("owner");
    const id = await read(scope);
    const { result } = await save(id, scope, {}, { merchant: "a\0b" });
    expect(result).toMatchObject({ _tag: "DbError" });
    void [saved, typed, load, eq, receiptItems, sql, REPEATED_ITEMS_LIMIT, beforeAll, afterAll];
  });
});
