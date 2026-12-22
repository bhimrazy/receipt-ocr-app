import { describe, expect, it } from "vitest";
import {
  refuseVerifyEmailSignInWithFactor,
  signInAfterVerification,
} from "@/lib/auth-verify-email";

const fakeDb = (row: { twoFactorEnabled: boolean; passkeyId: string | null } | undefined) => {
  const chain = {
    select: () => chain,
    from: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    limit: async () => (row ? [row] : []),
  };
  return chain as never;
};

class Redirect extends Error {}
const verifyCtx = (callbackURL?: string) =>
  ({
    path: "/verify-email",
    query: { callbackURL },
    redirect: (url: string) => new Redirect(url),
  }) as never;

describe("signInAfterVerification", () => {
  it("keeps the sign-in page's own redirect and adds the notice", () => {
    expect(signInAfterVerification("/sign-in?redirect=%2Fapp%2Fhistory")).toBe(
      "/sign-in?redirect=%2Fapp%2Fhistory&verified=1",
    );
  });

  it("sends another page through sign-in", () => {
    expect(signInAfterVerification("/accept-invitation/abc")).toBe(
      "/sign-in?redirect=%2Faccept-invitation%2Fabc&verified=1",
    );
  });

  it("falls back to the app for a missing or off-site target", () => {
    expect(signInAfterVerification(undefined)).toBe("/sign-in?redirect=%2Fapp&verified=1");
    expect(signInAfterVerification("https://evil.example/x")).toBe(
      "/sign-in?redirect=%2Fapp&verified=1",
    );
  });
});

describe("refuseVerifyEmailSignInWithFactor", () => {
  it("lets the confirmation link sign in a user with no second factor", async () => {
    const db = fakeDb({ twoFactorEnabled: false, passkeyId: null });
    await expect(refuseVerifyEmailSignInWithFactor(db, "u1", verifyCtx())).resolves.toBeUndefined();
  });

  it("sends a user with an authenticator app or a passkey to sign in instead", async () => {
    for (const row of [
      { twoFactorEnabled: true, passkeyId: null },
      { twoFactorEnabled: false, passkeyId: "pk1" },
    ]) {
      const refused = refuseVerifyEmailSignInWithFactor(
        fakeDb(row),
        "u1",
        verifyCtx("/sign-in?redirect=%2Fapp"),
      );
      await expect(refused).rejects.toThrow(new Redirect("/sign-in?redirect=%2Fapp&verified=1"));
    }
  });

  it("leaves every other way of creating a session alone", async () => {
    const db = fakeDb({ twoFactorEnabled: true, passkeyId: "pk1" });
    const ctx = { path: "/sign-in/email", redirect: () => new Error() } as never;
    await expect(refuseVerifyEmailSignInWithFactor(db, "u1", ctx)).resolves.toBeUndefined();
    await expect(refuseVerifyEmailSignInWithFactor(db, "u1", null)).resolves.toBeUndefined();
  });
});
