import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";
import {
  accountExistsPath,
  confirmationLinkUrl,
  confirmedLink,
  isEmailChangeToken,
  ownReturnPage,
  proveSignUpBrowser,
  refuseUnconfirmedMove,
  refuseVerifyEmailSignInWithFactor,
  signInAfterVerification,
  verificationGate,
} from "@/lib/auth-verify-email";
import { confirmClaim, sealSignUpProof, SIGNUP_PROOF_COOKIE } from "@/lib/signup-proof";

const fakeDb = (row: Record<string, unknown> | undefined) => {
  const chain = {
    select: () => chain,
    from: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    limit: async () => (row ? [row] : []),
  };
  return chain as never;
};

const token = (claims: object) =>
  `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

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

  it("drops the marker that would explain a used link", () => {
    expect(signInAfterVerification("/sign-in?link=1&redirect=%2Fapp%2Fhistory")).toBe(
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
    for (const page of ["https://evil.example/x", "/sign-in?redirect=%2F%2Fevil.example"]) {
      expect(signInAfterVerification(page)).toBe("/sign-in?redirect=%2Fapp&verified=1");
    }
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

  it("passes only a page of ours on to /confirm-email", async () => {
    const elsewhere = new Request(link.replace("%2Fsign-in", "%2Fapi%2Fauth%2Fsign-out"));
    await expect(verificationGate(target, elsewhere, deps().deps)).rejects.toMatchObject({
      headers: { Location: "/confirm-email?token=t.k.n&callbackURL=%2Fapp" },
    });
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

describe("the return page in a confirmation link", () => {
  const link = (callbackURL: string) =>
    `https://app.example/api/auth/verify-email?token=t.k.n&callbackURL=${encodeURIComponent(callbackURL)}`;
  const invitation = "/sign-in?link=1&redirect=%2Faccept-invitation%2Fabc";

  it("is ours or an invitation when the email is built", () => {
    expect(confirmationLinkUrl(link(invitation))).toBe(link(invitation));
    expect(confirmationLinkUrl(link("/app/settings/security"))).toBe(
      link("/app/settings/security"),
    );
    for (const other of ["/", "/api/auth/sign-out", "https://other.example/"]) {
      expect(confirmationLinkUrl(link(other)), other).toBe(link("/app"));
    }
  });

  it("is checked in the request that asks for the email", () => {
    const ask = (body: object) => ownReturnPage({ path: "/sign-up/email", body } as never);
    expect(ask({ email: "a@example.com", callbackURL: "/api/auth/sign-out" })).toEqual({
      context: { body: { email: "a@example.com", callbackURL: "/app" } },
    });
    expect(ask({ email: "a@example.com" })).toBeUndefined();
  });

  it("is checked again when the link is opened, with the token untouched", () => {
    const open = (query: object) => ownReturnPage({ path: "/verify-email", query } as never);
    expect(open({ token: "t", callbackURL: invitation })).toEqual({
      context: { query: { token: "t", callbackURL: invitation } },
    });
    expect(open({ token: "t", callbackURL: "/api/auth/sign-out" })).toEqual({
      context: { query: { token: "t", callbackURL: "/app" } },
    });
    expect(open({ token: "t" })).toBeUndefined();
  });
});

describe("isEmailChangeToken", () => {
  it("tells an email-change link from a sign-up one", () => {
    expect(isEmailChangeToken(token({ email: "a@example.com", updateTo: "b@example.com" }))).toBe(
      true,
    );
    expect(isEmailChangeToken(token({ email: "a@example.com" }))).toBe(false);
    expect(isEmailChangeToken("garbage")).toBe(false);
  });
});

describe("the sign-up proof after a confirmation link", () => {
  const key = "unit-test-secret-0123456789abcdef0123456789";
  const own = token({ email: "owner@example.com" });
  const to = (Location: string) => new APIError("FOUND", undefined, { Location });

  /** Whether the cookie was cleared after /verify-email answered `returned`. */
  const cleared = async (returned: unknown, linkToken = own) => {
    const sealed = await sealSignUpProof(key, {
      email: "owner@example.com",
      name: "Owner",
      passwordHash: "h",
    });
    const setCookie = vi.fn();
    await proveSignUpBrowser(
      fakeDb(undefined),
      {
        path: "/verify-email",
        query: { token: linkToken },
        headers: new Headers({ cookie: `${SIGNUP_PROOF_COOKIE}=${sealed}` }),
        getCookie: () => sealed,
        setCookie,
        context: { returned, secretConfig: key },
      } as never,
      { required: true, hash: async (p) => p },
    );
    return setCookie.mock.calls.length > 0;
  };

  it("is cleared once its own address is confirmed", async () => {
    expect(await cleared(to("/sign-in"))).toBe(true);
    expect(await cleared({ status: true })).toBe(true);
  });

  it("is kept after an expired or damaged link, or one that goes on to /confirm-email", async () => {
    expect(await cleared(to("/sign-in?redirect=%2Fapp&error=TOKEN_EXPIRED"))).toBe(false);
    expect(await cleared(to("/sign-in?error=INVALID_TOKEN"), "damaged")).toBe(false);
    expect(await cleared(to("/confirm-email?token=t"))).toBe(false);
    expect(await cleared(new APIError("UNAUTHORIZED", { code: "TOKEN_EXPIRED" }))).toBe(false);
  });

  it("is kept when another account's link is opened here", async () => {
    expect(await cleared(to("/sign-in"), token({ email: "other@example.com" }))).toBe(false);
    const change = token({ email: "owner@example.com", updateTo: "new@example.com" });
    expect(await cleared(to("/app"), change)).toBe(false);
  });
});

describe("confirmedLink", () => {
  const opened = (linkToken?: string) =>
    new Request(
      `https://app.example/api/auth/verify-email${linkToken === undefined ? "" : `?token=${linkToken}`}`,
    );

  it("tells a sign-up's link from an email change's", () => {
    expect(confirmedLink(opened(token({ email: "a@example.com" })))).toBe("sign-up");
    const change = token({ email: "a@example.com", updateTo: "b@example.com" });
    expect(confirmedLink(opened(change))).toBe("email-change");
  });

  it("answers null for a token it can't read, or without a request", () => {
    for (const request of [
      undefined,
      opened(),
      opened("not-a-jwt"),
      opened(`h.${Buffer.from("null").toString("base64url")}.s`),
      opened(token({})),
    ]) {
      expect(confirmedLink(request)).toBeNull();
    }
  });

  it("knows a sign-up finished on /confirm-email only once it was taken over", () => {
    const claim = (tookOver: boolean) =>
      confirmClaim.run({ password: "chosen-pass", tookOver }, () => confirmedLink(undefined));
    expect(claim(true)).toBe("sign-up");
    expect(claim(false)).toBeNull();
  });
});

describe("refuseUnconfirmedMove", () => {
  const change = token({ email: "a@example.com", updateTo: "b@example.com", userId: "u1" });
  const move = (emailVerified: boolean, linkToken = change) =>
    refuseUnconfirmedMove(fakeDb({ emailVerified }), {
      query: { token: linkToken },
      redirect: (url: string) => new Redirect(url),
    } as never);

  it("answers an unconfirmed account's email-change link as one that can't be used", async () => {
    await expect(move(false)).rejects.toThrow(new Redirect("/sign-in?error=INVALID_TOKEN"));
  });

  it("leaves a confirmed account's change and every other link alone", async () => {
    await expect(move(true)).resolves.toBeUndefined();
    await expect(move(false, token({ email: "a@example.com" }))).resolves.toBeUndefined();
    await expect(move(false, "damaged")).resolves.toBeUndefined();
  });
});

describe("accountExistsPath", () => {
  it("opens plain sign-in, keeping only an invitation", () => {
    expect(accountExistsPath("/sign-in?link=1&redirect=%2Faccept-invitation%2Fabc")).toBe(
      "/sign-in?redirect=%2Faccept-invitation%2Fabc",
    );
    for (const page of [
      "/sign-in",
      "/sign-in?link=1",
      "/sign-in?redirect=%2Fapp%2Fsettings",
      "/sign-in?redirect=%2Faccept-invitation%2F..%2Fapp%2Fsettings",
      "https://evil.example/accept-invitation/abc",
    ]) {
      expect(accountExistsPath(page), page).toBe("/sign-in");
    }
  });
});
