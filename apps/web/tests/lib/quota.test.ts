import { QuotaExceeded, withWideEvent, type WideEvent } from "@receipt-ocr/core";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/runtime", () => ({ runtime: {} }));
vi.mock("@/lib/session", () => ({}));
vi.mock("@/lib/plan-limits", () => ({
  uploadPlan: () => Effect.succeed({ plan: "pro", policy: {}, limits: {} }),
}));
vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/core")>()),
  enforceQuota: () => Effect.fail(new QuotaExceeded({ message: "Too many", kind: "minute" })),
}));

const { enforceUploadQuota } = await import("@/lib/quota");

it("names the plan on the event of an upload refused by its limit", async () => {
  const event: WideEvent = { event: "receipt.upload" };
  const refused = await Effect.runPromise(
    enforceUploadQuota({ userId: "u_1", organizationId: "org_1" }).pipe(
      withWideEvent(event),
      Effect.flip,
    ) as Effect.Effect<unknown>,
  );
  expect(refused).toBeInstanceOf(QuotaExceeded);
  expect(event.plan).toBe("pro");
});
