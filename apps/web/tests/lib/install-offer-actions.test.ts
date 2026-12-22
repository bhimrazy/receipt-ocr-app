import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveScope } from "@/lib/session";
import { setProductEventSender, type ProductEvent } from "@/lib/telemetry/analytics";

let scope: ActiveScope | null = null;
vi.mock("@/lib/session", () => ({ getActiveScope: async () => scope }));
const hitRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@receipt-ocr/core", () => ({ hitRateLimit }));
// The mocked limiter returns its verdict, or a rejected promise, as is.
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: (verdict: unknown) => verdict } }));

const { recordInstallOffer } = await import("@/lib/install-offer-actions");

const sent: ProductEvent[] = [];
beforeEach(() => {
  sent.length = 0;
  hitRateLimit.mockReset();
  hitRateLimit.mockReturnValue(Promise.resolve({ allowed: true }));
  setProductEventSender((event) => sent.push(event));
  scope = { organizationId: "org_1", userId: "u_1", role: "owner" };
});
afterEach(() => setProductEventSender(undefined));

describe("recordInstallOffer", () => {
  it("sends install_offer with action, surface and platform only", async () => {
    await recordInstallOffer({ action: "shown", surface: "card", platform: "ios_safari" });
    expect(sent).toEqual([
      {
        name: "install_offer",
        userId: "u_1",
        workspaceId: "org_1",
        props: { action: "shown", surface: "card", platform: "ios_safari", workspace_id: "org_1" },
      },
    ]);
  });

  it("drops values outside the vocabulary", async () => {
    await recordInstallOffer({ action: "clicked", surface: "card", platform: "chromium" } as never);
    await recordInstallOffer({ action: "shown", surface: "/app/x", platform: "chromium" } as never);
    await recordInstallOffer(null as never);
    expect(sent).toEqual([]);
  });

  it("sends nothing signed out or while an admin impersonates", async () => {
    scope = null;
    await recordInstallOffer({ action: "shown", surface: "menu", platform: "chromium" });
    scope = { organizationId: "org_1", userId: "u_1", role: "owner", impersonatedBy: "admin_1" };
    await recordInstallOffer({ action: "shown", surface: "menu", platform: "chromium" });
    expect(sent).toEqual([]);
  });

  it("sends nothing past the per-user limit, or when the limiter fails", async () => {
    hitRateLimit.mockReturnValueOnce(Promise.resolve({ allowed: false }));
    await recordInstallOffer({ action: "shown", surface: "menu", platform: "chromium" });
    hitRateLimit.mockImplementationOnce(() => Promise.reject(new Error("db down")));
    await recordInstallOffer({ action: "shown", surface: "menu", platform: "chromium" });
    expect(sent).toEqual([]);
    expect(hitRateLimit).toHaveBeenCalledWith("install-offer:u_1", 3_600_000, 60);
  });
});
