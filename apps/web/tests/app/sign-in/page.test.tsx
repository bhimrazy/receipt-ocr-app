import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SignInPage from "@/app/sign-in/page";
import { sealSignUpProof, SIGNUP_PROOF_COOKIE, SIGNUP_PROOF_SECONDS } from "@/lib/signup-proof";

const secret = "unit-test-secret-0123456789abcdef0123456789";
const mocks = vi.hoisted(() => ({ cookie: "" }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: mocks.cookie }) }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/sign-in",
}));
vi.mock("@/lib/session", () => ({ getSession: async () => null }));
vi.mock("@/lib/auth", () => ({
  authEnabled: true,
  auth: {
    $context: Promise.resolve({ secretConfig: "unit-test-secret-0123456789abcdef0123456789" }),
  },
}));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  authEnabled: true,
  requireEmailVerification: true,
}));

type Params = Awaited<Parameters<typeof SignInPage>[0]["searchParams"]>;
const page = async (params: Params) => {
  const stream = await renderToReadableStream(
    await SignInPage({ searchParams: Promise.resolve(params) }),
  );
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
};

const signUp = (now?: number) =>
  sealSignUpProof(
    secret,
    {
      email: "owner@example.com",
      name: "Owner",
      passwordHash: "h",
      returnTo: "/sign-in?link=1&redirect=%2Faccept-invitation%2Fabc",
    },
    now,
  );
const holding = (sealed: string) => {
  mocks.cookie = `${SIGNUP_PROOF_COOKIE}=${sealed}`;
};
const asksForPassword = (html: string) => html.includes('type="password"');

describe("/sign-in after a confirmation link", () => {
  beforeEach(() => {
    mocks.cookie = "";
  });

  it("offers a new link without a password in the browser that signed up", async () => {
    holding(await signUp());
    for (const [error, title] of [
      ["TOKEN_EXPIRED", "This link has expired"],
      ["INVALID_TOKEN", "This link can&#x27;t be used"],
    ] as const) {
      const html = await page({ error });
      expect(html).toContain(title);
      expect(html).toContain("owner@example.com");
      expect(html).toContain("You won&#x27;t need your password");
      expect(html).toContain("Send a new email");
      expect(html).toContain('href="/sign-up?redirect=%2Faccept-invitation%2Fabc"');
      expect(html).toContain("Already confirmed it?");
      expect(html).toContain('href="/sign-in?redirect=%2Faccept-invitation%2Fabc"');
      expect(asksForPassword(html)).toBe(false);
    }
  });

  it("shows the sign-in form anywhere else, whatever the URL says about the address", async () => {
    const late = await signUp(Date.now() - (SIGNUP_PROOF_SECONDS + 60) * 1000);
    for (const sealed of ["", "damaged", late]) {
      holding(sealed);
      const html = await page({ error: "TOKEN_EXPIRED", email: "owner@example.com" } as Params);
      expect(html).toContain("confirmation link has expired");
      expect(html).not.toContain("owner@example.com");
      expect(asksForPassword(html)).toBe(true);
    }
  });

  it("explains a link that was already used", async () => {
    const html = await page({ link: "1" });
    expect(html).toContain("This email is already confirmed. Sign in to continue.");
    expect(html).toContain("If you chose a password on another device, use that one.");
    expect(await page({})).not.toContain("already confirmed");
    expect(await page({ link: "1", verified: "1" })).not.toContain("already confirmed");
    expect(await page({ link: "1", error: "TOKEN_EXPIRED" })).not.toContain("already confirmed");
  });
});
