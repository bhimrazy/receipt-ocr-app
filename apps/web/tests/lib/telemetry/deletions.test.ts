import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: Effect.runPromise } }));

const { setProductEventSender } = await import("@/lib/telemetry/analytics");
const { accountAge, noteLeaver, planBeforeDelete, trackAccountDeleted } =
  await import("@/lib/telemetry/deletions");

const sent: unknown[] = [];
const now = Date.parse("2027-01-31T12:00:00Z");
const leaver = (role = "user") => ({
  id: "u_1",
  email: "jane@example.com",
  createdAt: new Date("2027-01-01T13:00:00Z"),
  role,
});

beforeEach(() => {
  sent.length = 0;
  setProductEventSender((event) => sent.push(event));
});
afterEach(() => setProductEventSender(undefined));

it("sends the plan, the receipts and a rough age, never who it was", () => {
  const user = leaver();
  noteLeaver(user, { plan: "pro", receipts: 4 });
  trackAccountDeleted(user, now);
  expect(sent).toEqual([
    { name: "account_deleted", userId: null, props: { plan: "pro", receipts: 4, age: "month" } },
  ]);
});

it.each([
  [0.99, "day"],
  [1, "week"],
  [7, "month"],
  [30, "year"],
  [365, "older"],
])("puts an account %s days old in %s", (days, age) => {
  expect(accountAge(new Date(now - days * 24 * 60 * 60 * 1000), now)).toBe(age);
});

it("never stops the delete when the plan can't be read or the send fails", async () => {
  expect(await planBeforeDelete(Effect.succeed({ plan: "pro" }))).toBe("pro");
  expect(await planBeforeDelete(Effect.fail(new Error("database down")))).toBeUndefined();
  setProductEventSender(() => {
    throw new Error("PostHog down");
  });
  expect(() => trackAccountDeleted(leaver(), now)).not.toThrow();
});

it("reads nothing without PostHog, and doesn't count a platform admin's own account", async () => {
  trackAccountDeleted(leaver("admin"), now);
  expect(sent).toEqual([]);
  setProductEventSender(undefined);
  const read = vi.fn(() => ({ plan: "pro" }));
  await planBeforeDelete(Effect.sync(read));
  expect(read).not.toHaveBeenCalled();
});
