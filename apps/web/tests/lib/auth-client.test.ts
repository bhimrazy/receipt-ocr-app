import { beforeEach, describe, expect, it, vi } from "vitest";
import { OFFLINE_MESSAGE } from "@/lib/api-request";
import { signOutAndClearHint } from "@/lib/auth-client";
import { clearSharedFiles } from "@/lib/share-target";
import { clearSignedInHint } from "@/lib/signed-in-hint";

const signOut = vi.hoisted(() => vi.fn());

vi.mock("better-auth/react", () => ({ createAuthClient: () => ({ signOut }) }));
vi.mock("@/lib/share-target", () => ({ clearSharedFiles: vi.fn() }));
vi.mock("@/lib/signed-in-hint", () => ({ clearSignedInHint: vi.fn() }));
vi.mock("@/lib/telemetry/client-errors", () => ({ reportCaughtError: vi.fn() }));

const refused = (status: number, code = "X") => ({
  data: null,
  error: { code, message: "refused", status, statusText: "" },
});

beforeEach(() => vi.clearAllMocks());

describe("signOutAndClearHint", () => {
  it("clears local state on success", async () => {
    signOut.mockResolvedValue({ data: { success: true }, error: null });
    expect(await signOutAndClearHint()).toEqual({ error: null });
    expect(clearSignedInHint).toHaveBeenCalledOnce();
    expect(clearSharedFiles).toHaveBeenCalledOnce();
  });

  it("treats a 4xx as signed out, so a gone session can't trap the user", async () => {
    signOut.mockResolvedValue(refused(403, "INVALID_ORIGIN"));
    expect(await signOutAndClearHint()).toEqual({ error: null });
    expect(clearSignedInHint).toHaveBeenCalledOnce();
    expect(clearSharedFiles).toHaveBeenCalledOnce();
  });

  it.each([
    ["a network failure", () => signOut.mockRejectedValue(new TypeError("Failed to fetch"))],
    ["a server error", () => signOut.mockResolvedValue(refused(502))],
    ["the rate limiter", () => signOut.mockResolvedValue(refused(429))],
  ])("keeps the user signed in after %s", async (_, arrange) => {
    arrange();
    const { error } = await signOutAndClearHint();
    expect(error).toEqual(expect.any(String));
    expect(clearSignedInHint).not.toHaveBeenCalled();
    expect(clearSharedFiles).not.toHaveBeenCalled();
  });

  it("says a network failure is the connection", async () => {
    signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await signOutAndClearHint()).toEqual({ error: OFFLINE_MESSAGE });
  });
});
