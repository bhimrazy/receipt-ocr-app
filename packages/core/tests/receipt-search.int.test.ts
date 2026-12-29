/**
 * What the Receipts search matches, and that the list, export and bulk delete select the same
 * receipts, against real Postgres. Skipped unless INTEGRATION=1.
 */
import { receiptGroupMembers, receiptGroups, receipts, user } from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { ReceiptRepo, type ReceiptFilters, type ReceiptScope } from "../src/repository";
import { Db } from "../src/services";
import { ensurePersonalWorkspace } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));
const repo = <A, E>(f: (r: typeof ReceiptRepo.Service) => Effect.Effect<A, E>) =>
  run(Effect.flatMap(ReceiptRepo, f));

const tag = `srch-${Date.now()}`;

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

const names = new Map<string, string>();

async function seed(
  scope: ReceiptScope,
  name: string,
  fields: Partial<typeof receipts.$inferInsert>,
) {
  const [row] = await db((d) =>
    d
      .insert(receipts)
      .values({
        organizationId: scope.organizationId,
        userId: scope.userId,
        status: "completed",
        fileName: `${name}.jpg`,
        ...fields,
      })
      .returning({ id: receipts.id }),
  );
  names.set(row!.id, name);
  return row!.id;
}

async function group(scope: ReceiptScope, name: string, receiptIds: string[]) {
  const [row] = await db((d) =>
    d
      .insert(receiptGroups)
      .values({ organizationId: scope.organizationId, name, color: "green" })
      .returning({ id: receiptGroups.id }),
  );
  await db((d) =>
    d
      .insert(receiptGroupMembers)
      .values(receiptIds.map((receiptId) => ({ groupId: row!.id, receiptId }))),
  );
  return row!.id;
}

const named = (ids: readonly string[]) => ids.map((id) => names.get(id)).sort();
const listed = async (scope: ReceiptScope, filters: ReceiptFilters) => {
  const page = await repo((r) => r.list(scope, filters, { limit: 50, offset: 0 }));
  expect(page.total).toBe(page.rows.length);
  return named(page.rows.map((row) => row.id));
};

describe.skipIf(!enabled)("receipt search", () => {
  let a: ReceiptScope;
  let b: ReceiptScope;

  beforeAll(async () => {
    a = await createUser("a");
    b = await createUser("b");
    await seed(a, "tea", { merchant: "Juniper Tea", total: "118.00", invoiceNumber: "INV-1031" });
    const hotel = await seed(a, "hotel", { merchant: "Hotel", total: "1180.50" });
    await seed(a, "percent", { merchant: "Half", total: "11.80", invoiceNumber: "50%_off" });
    await seed(a, "refund", { merchant: "Refund", total: "-118.00" });
    await seed(a, "broken", { status: "failed", total: null });
    await seed(a, "scanning", { status: "processing", total: null });
    await group(a, "Kathmandu trip", [hotel]);

    const theirs = await seed(b, "theirs", {
      merchant: "Elsewhere",
      total: "118.00",
      invoiceNumber: "INV-1031",
    });
    // A stray link from another workspace's group must not make its name searchable here.
    await group(b, "Secret plan", [theirs, hotel]);
  });
  afterAll(() => runtime.dispose());

  it.each([
    ["juniper", ["tea"]],
    ["hotel.jpg", ["hotel"]],
    ["inv-1031", ["tea"]],
    ["1031", ["tea"]],
    ["kathmandu", ["hotel"]],
    ["118", ["tea"]],
    ["118.00", ["tea"]],
    ["$118", ["tea"]],
    ["1180.5", ["hotel"]],
    ["1,180.50", ["hotel"]],
    ["1.180,50", ["hotel"]],
    ["Rs. 118", ["tea"]],
    ["1.180", []],
    ["-118", ["refund"]],
    ["118.01", []],
    ["Secret plan", []],
  ])("%s finds %j", async (q, expected) => {
    expect(await listed(a, { q })).toEqual(expected);
  });

  it("takes LIKE wildcards literally in every field", async () => {
    expect(await listed(a, { q: "%" })).toEqual(["percent"]);
    expect(await listed(a, { q: "_" })).toEqual(["percent"]);
    expect(await listed(a, { q: "50%_off" })).toEqual(["percent"]);
    expect(await listed(a, { q: "kath%" })).toEqual([]);
    expect(await listed(a, { q: "\\" })).toEqual([]);
  });

  it("leaves out of an export, and counts, receipts with no data unless they were asked for", async () => {
    const exported = async (filters: ReceiptFilters, includeUnread?: boolean) => {
      const result = await repo((r) => r.exportRows(a, filters, { limit: 50, includeUnread }));
      return { names: named(result.rows.map((row) => row.id)), leftOut: result.leftOut };
    };
    expect(await exported({})).toEqual({
      names: ["hotel", "percent", "refund", "tea"],
      leftOut: 2,
    });
    expect(await exported({ status: "processing" })).toEqual({ names: ["scanning"], leftOut: 0 });
    expect(await exported({ q: "broken" })).toEqual({ names: [], leftOut: 1 });
    expect(await exported({ status: "failed" })).toEqual({ names: ["broken"], leftOut: 0 });
    const ids = [...names].flatMap(([id, name]) => (name === "broken" ? [id] : []));
    expect(await exported({ ids })).toEqual({ names: [], leftOut: 1 });
    expect(await exported({ ids }, true)).toEqual({ names: ["broken"], leftOut: 0 });
  });

  it("list, select all, export and bulk delete pick the same receipts", async () => {
    // Its own workspace, because the last step deletes what matched.
    const c = await createUser("c");
    const trip = await seed(c, "c-group", { merchant: "Bus", total: "5.00" });
    await seed(c, "c-total", { merchant: "Shop", total: "77.10" });
    await seed(c, "c-bill", { merchant: "Kiosk", total: "9.00", invoiceNumber: "X-77.10-A" });
    await seed(c, "c-failed", { status: "failed", fileName: "77.10.jpg" });
    await seed(c, "c-other", { merchant: "Other", total: "771.00" });
    await group(c, "Budget 77.10", [trip]);

    const filters = { q: "77.10" };
    const matched = ["c-bill", "c-failed", "c-group", "c-total"];
    expect(await listed(c, filters)).toEqual(matched);
    expect(named(await repo((r) => r.matchingIds(c, filters, 50)))).toEqual(matched);
    const { rows, leftOut } = await repo((r) => r.exportRows(c, filters, { limit: 50 }));
    expect(named(rows.map((row) => row.id))).toEqual(["c-bill", "c-group", "c-total"]);
    expect(rows.length + leftOut).toBe(matched.length);
    const deleted = await repo((r) => r.removeMany(c, { filters, expected: matched.length }));
    expect(deleted.kind === "deleted" && named(deleted.deleted)).toEqual(matched);
    expect(await listed(c, {})).toEqual(["c-other"]);
  });
});
