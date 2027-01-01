import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  callbackNotice,
  connectAfterSignIn,
  isConnectPage,
} from "@/components/auth/sign-in-notices";

const text = (code: string, provider?: string, canSignUp?: boolean) => {
  const node = callbackNotice(code, provider, canSignUp);
  return node ? renderToStaticMarkup(<>{node}</>) : null;
};

describe("callbackNotice", () => {
  it("names the provider that isn't connected and offers a password by email", () => {
    const html = text("account_not_linked", "google")!;
    expect(html).toContain("Google isn&#x27;t connected to your ReceiptOCR account yet");
    expect(html).toContain("sign in the same way, then connect Google in Settings, Security");
    expect(html).toContain("Set a password by email");
    expect(html).toContain('href="/forgot-password"');
  });

  it("falls back to neutral words for an unknown provider value", () => {
    const html = text("account_not_linked", "<script>")!;
    expect(html).toContain("That sign-in option isn&#x27;t connected");
    expect(html).not.toContain("<script>");
  });

  it("asks for a confirmed provider address, linking GitHub's settings in a new tab", () => {
    const github = text("email_not_verified", "github")!;
    expect(github).toContain("GitHub says your email address isn&#x27;t confirmed");
    expect(github).toContain('href="https://github.com/settings/emails"');
    expect(github).toContain("(opens in a new tab)");
    const google = text("email_not_verified", "google")!;
    expect(google).toContain("Confirm it with Google");
    expect(google).not.toContain("github.com");
    expect(google).toContain('href="/sign-up"');
    expect(text("email_not_verified", "google", false)).not.toContain("/sign-up");
  });

  it("says which account can't finish an email change", () => {
    const html = text("provider_account_unknown", "github")!;
    expect(html).toContain("That GitHub account isn&#x27;t connected to a ReceiptOCR account");
    expect(text("provider_account_unknown", "<script>")).toContain("That account isn");
  });

  it("explains an expired confirmation link and leaves other codes to the error slot", () => {
    expect(text("TOKEN_EXPIRED")).toContain("confirmation link has expired");
    expect(text("access_denied")).toBeNull();
    expect(text("")).toBeNull();
  });

  it("opens the Connect button after sign-in", () => {
    expect(connectAfterSignIn("github")).toBe(
      "/app/settings/security?connect=github#sign-in-methods-heading",
    );
    expect(isConnectPage(connectAfterSignIn("google"))).toBe(true);
    expect(isConnectPage("/app/settings/security")).toBe(false);
  });
});
