import { describe, expect, it } from "vitest";
import {
  afterConfirmation,
  isEmailChangeToken,
  refuseVerifyEmailSignInWithFactor,
  signInAfterVerification,
  verificationGate,
} from "@/lib/auth-verify-email";
import { confirmClaim, sealSignUpProof, SIGNUP_PROOF_COOKIE } from "@/lib/signup-proof";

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

describe("verificationGate", () => {
  const key = "unit-test-secret-0123456789abcdef0123456789";
  const target = { id: "u1", email: "owner@example.com" };
  const link = "https://app.example/api/auth/verify-email?token=t.k.n&callbackURL=%2Fsign-in";
  const request = (cookie = "") => new Request(link, { headers: { cookie } });
  const deps = (took = true) => {
    const calls: unknown[] = [];
    return {
      calls,
      deps: {
        key,
        required: true,
        hash: async (p: string) => `hashed:${p}`,
        takeOver: async (input: unknown) => {
          calls.push(input);
          return took;
        },
      },
    };
  };

  it("sends a browser without a proof on to /confirm-email and writes nothing", async () => {
    const { calls, deps: d } = deps();
    await expect(verificationGate(target, request(), d)).rejects.toMatchObject({
      statusCode: 302,
      headers: { Location: "/confirm-email?token=t.k.n&callbackURL=%2Fsign-in" },
    });
    expect(calls).toEqual([]);
  });

  it("hands the account over with the sealed password in the browser that signed up", async () => {
    const { calls, deps: d } = deps();
    const sealed = await sealSignUpProof(key, {
      email: "Owner@example.com",
      name: "Owner",
      passwordHash: "sealed-hash",
    });
    await verificationGate(target, request(`${SIGNUP_PROOF_COOKIE}=${sealed}`), d);
    expect(calls).toEqual([
      {
        userId: "u1",
        email: "owner@example.com",
        password: { hash: "sealed-hash" },
        name: "Owner",
      },
    ]);
  });

  it("ignores a proof for another address", async () => {
    const { calls, deps: d } = deps();
    const sealed = await sealSignUpProof(key, {
      email: "someone@example.com",
      name: "X",
      passwordHash: "h",
    });
    await expect(
      verificationGate(target, request(`${SIGNUP_PROOF_COOKIE}=${sealed}`), d),
    ).rejects.toMatchObject({ statusCode: 302 });
    expect(calls).toEqual([]);
  });

  it("uses the password chosen on /confirm-email and reports whether it took over", async () => {
    for (const took of [true, false]) {
      const { calls, deps: d } = deps(took);
      const claim = { password: "chosen-pass", name: "owner", tookOver: false };
      const run = confirmClaim.run(claim, () => verificationGate(target, undefined, d));
      if (took) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
      expect(claim.tookOver).toBe(took);
      expect(calls).toEqual([
        {
          userId: "u1",
          email: "owner@example.com",
          password: { hash: "hashed:chosen-pass" },
          name: "owner",
        },
      ]);
    }
  });

  it("does nothing when the deployment doesn't require confirmation", async () => {
    const { calls, deps: d } = deps();
    await expect(
      verificationGate(target, request(), { ...d, required: false }),
    ).resolves.toBeUndefined();
    expect(calls).toEqual([]);
  });
});

describe("afterConfirmation", () => {
  it("opens the page the sign-in link was keeping", () => {
    expect(afterConfirmation("/sign-in?redirect=%2Faccept-invitation%2Fabc")).toBe(
      "/accept-invitation/abc",
    );
    expect(afterConfirmation("/sign-in")).toBe("/app");
    expect(afterConfirmation("https://evil.example/")).toBe("/app");
  });
});

describe("isEmailChangeToken", () => {
  const token = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  it("tells an email-change link from a sign-up one", () => {
    expect(isEmailChangeToken(token({ email: "a@example.com", updateTo: "b@example.com" }))).toBe(
      true,
    );
    expect(isEmailChangeToken(token({ email: "a@example.com" }))).toBe(false);
    expect(isEmailChangeToken("garbage")).toBe(false);
  });
});
