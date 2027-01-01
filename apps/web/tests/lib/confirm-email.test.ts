import { signJWT } from "better-auth/crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { inspectConfirmationLink } from "@/lib/confirm-email";

const secret = "unit-test-secret-0123456789abcdef0123456789";
const mocks = vi.hoisted(() => ({ find: vi.fn() }));

vi.mock("@/lib/auth", () => ({
  auth: { $context: Promise.resolve({ secret: "unit-test-secret-0123456789abcdef0123456789" }) },
}));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: async (value: unknown) => value } }));
vi.mock("@receipt-ocr/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/core")>()),
  findAccountForLink: mocks.find,
}));

const claims = { email: "Owner@example.com", userId: "u1" };
const row = (emailVerified: boolean) => ({ email: "owner@example.com", emailVerified });

describe("inspectConfirmationLink", () => {
  beforeEach(() => {
    mocks.find.mockReset().mockReturnValue(row(false));
  });

  it("names the address of an account that still waits for confirmation", async () => {
    const link = await inspectConfirmationLink(await signJWT(claims, secret, 3600));
    expect(link).toEqual({ state: "pending", email: "owner@example.com" });
    expect(mocks.find).toHaveBeenCalledWith("u1", "owner@example.com");
  });

  it("reports a link whose account is already confirmed as used", async () => {
    mocks.find.mockReturnValue(row(true));
    expect(await inspectConfirmationLink(await signJWT(claims, secret, 3600))).toEqual({
      state: "used",
    });
  });

  it("can't use a link for another user, an email change or an unknown payload", async () => {
    const change = { ...claims, updateTo: "new@example.com" };
    for (const payload of [change, { email: "owner@example.com" }, { userId: "u1" }]) {
      expect(await inspectConfirmationLink(await signJWT(payload, secret, 3600))).toEqual({
        state: "broken",
      });
    }
    expect(mocks.find).not.toHaveBeenCalled();
    // No account has this id and address together.
    mocks.find.mockReturnValue(null);
    expect(await inspectConfirmationLink(await signJWT(claims, secret, 3600))).toEqual({
      state: "broken",
    });
  });

  it("tells expired from damaged without looking up the address", async () => {
    expect(await inspectConfirmationLink(await signJWT(claims, secret, -60))).toEqual({
      state: "expired",
    });
    const otherKey = await signJWT(claims, `${secret}-other`, 3600);
    const otherKeyAndPast = await signJWT(claims, `${secret}-other`, -60);
    for (const token of [otherKey, otherKeyAndPast, "damaged", "", null, undefined]) {
      expect(await inspectConfirmationLink(token)).toEqual({ state: "broken" });
    }
    expect(mocks.find).not.toHaveBeenCalled();
  });
});
