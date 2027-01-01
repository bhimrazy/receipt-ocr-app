import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const accountPlan = vi.hoisted(() => vi.fn());
vi.mock("@receipt-ocr/core", () => ({ accountPlan }));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: Effect.runPromise } }));

const { setProductEventSender } = await import("@/lib/telemetry/analytics");
const { noteLeaver, trackAccountDeleted } = await import("@/lib/telemetry/deletions");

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
  accountPlan.mockReset().mockReturnValue(Effect.succeed({ plan: "pro" }));
  setProductEventSender((event) => sent.push(event));
});
afterEach(() => setProductEventSender(undefined));

it("sends the plan from before the delete and the account's age, never who it was", async () => {
  const user = leaver();
  await noteLeaver(user);
  expect(sent).toEqual([]);
  trackAccountDeleted(user, now);
  expect(sent).toEqual([
    { name: "account_deleted", userId: null, props: { plan: "pro", age_days: 29 } },
  ]);
});

it("never stops the delete when the plan can't be read or the send fails", async () => {
  accountPlan.mockReturnValue(Effect.fail(new Error("database down")));
  const user = leaver();
  await noteLeaver(user);
  trackAccountDeleted(user, now);
  expect(sent).toMatchObject([{ props: { age_days: 29 } }]);

  setProductEventSender(() => {
    throw new Error("PostHog down");
  });
  expect(() => trackAccountDeleted(user, now)).not.toThrow();
});

it("reads and sends nothing without PostHog, or for a platform admin's own account", async () => {
  trackAccountDeleted(leaver("admin"), now);
  expect(sent).toEqual([]);
  const read = vi.fn(() => ({ plan: "pro" }));
  accountPlan.mockReturnValue(Effect.sync(read));
  setProductEventSender(undefined);
  await noteLeaver(leaver());
  expect(read).not.toHaveBeenCalled();
});
