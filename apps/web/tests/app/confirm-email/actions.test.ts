import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { choosePasswordAction } from "@/app/confirm-email/actions";
import { confirmClaim } from "@/lib/signup-proof";

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), verify: vi.fn(), allow: vi.fn() }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { verifyEmail: mocks.verify } } }));
vi.mock("@/lib/confirm-email", () => ({ inspectConfirmationLink: mocks.inspect }));
vi.mock("@/lib/email-limits", () => ({ allowPasswordChoice: mocks.allow }));

const pending = { state: "pending", email: "owner@example.com" };
const callbackURL = "/sign-in?link=1&redirect=%2Faccept-invitation%2Fabc";
const save = (password = "chosen-password") =>
  choosePasswordAction({ token: "t", password, callbackURL });

/** What the verification hook does when it hands the account over. */
const takeOver = () => {
  confirmClaim.getStore()!.tookOver = true;
};

describe("choosePasswordAction", () => {
  beforeEach(() => {
    mocks.inspect.mockReset().mockResolvedValue(pending);
    mocks.verify.mockReset().mockImplementation(async () => takeOver());
    mocks.allow.mockReset().mockResolvedValue(true);
  });

  it("confirms with the chosen password and a name from the address, then opens the kept page", async () => {
    let claim: unknown;
    mocks.verify.mockImplementation(async () => {
      claim = { ...confirmClaim.getStore() };
      takeOver();
    });
    expect(await save()).toEqual({ ok: true, redirectTo: "/accept-invitation/abc" });
    expect(claim).toEqual({ password: "chosen-password", name: "owner", tookOver: false });
    expect(mocks.verify).toHaveBeenCalledWith(expect.objectContaining({ query: { token: "t" } }));
  });

  it("checks the password's length before touching the link", async () => {
    for (const password of ["short", "x".repeat(129), undefined as unknown as string]) {
      expect(await choosePasswordAction({ token: "t", password, callbackURL })).toMatchObject({
        ok: false,
        error: expect.stringContaining("characters"),
      });
    }
    expect(mocks.inspect).not.toHaveBeenCalled();
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("saves nothing for a link that is used, expired or broken", async () => {
    for (const state of ["used", "expired", "broken"]) {
      mocks.inspect.mockResolvedValue({ state });
      expect(await save()).toEqual({ ok: false, link: state });
    }
    expect(mocks.verify).not.toHaveBeenCalled();
    // Only a working link counts, against the address it was mailed to.
    expect(mocks.allow).not.toHaveBeenCalled();
  });

  it("stops before the password is hashed once the link's address is over the limit", async () => {
    mocks.allow.mockResolvedValue(false);
    expect(await save()).toEqual({
      ok: false,
      error: "Too many attempts. Try again in 15 minutes.",
    });
    expect(mocks.allow).toHaveBeenCalledWith("owner@example.com");
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it("opens the app when the link's return page isn't one of ours", async () => {
    const saved = await choosePasswordAction({
      token: "t",
      password: "chosen-password",
      callbackURL: "/sign-in?redirect=%2Fapi%2Fauth%2Fsign-out",
    });
    expect(saved).toEqual({ ok: true, redirectTo: "/app" });
  });

  it("reports the link's state when the account was confirmed in the meantime", async () => {
    mocks.verify.mockResolvedValue({ status: true });
    mocks.inspect.mockResolvedValueOnce(pending).mockResolvedValueOnce({ state: "used" });
    expect(await save()).toEqual({ ok: false, link: "used" });

    mocks.verify.mockRejectedValue(new APIError("BAD_REQUEST", { code: "INVALID_TOKEN" }));
    expect(await save()).toEqual({ ok: false, link: "broken" });
  });

  it("sends a confirmed account that needs its second factor to sign in", async () => {
    mocks.verify.mockImplementation(async () => {
      takeOver();
      throw new APIError("FOUND");
    });
    expect(await save()).toEqual({
      ok: true,
      redirectTo: "/sign-in?redirect=%2Faccept-invitation%2Fabc&verified=1",
    });
  });

  it("asks to try again after an unexpected failure", async () => {
    mocks.verify.mockRejectedValue(new Error("connection lost"));
    expect(await save()).toEqual({ ok: false, error: "Something went wrong. Try again." });
  });
});
