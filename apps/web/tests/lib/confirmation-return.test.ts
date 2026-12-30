import { describe, expect, it } from "vitest";
import { confirmationCallback, confirmationPage } from "@/lib/confirmation-return";

const inSignIn = (page: string) => `/sign-in?link=1&redirect=${encodeURIComponent(page)}`;

const allowed = [
  "/app",
  "/app/",
  "/app/settings/security",
  "/app/receipts/0b7c1f7e-1d5a-4f0e-9d53-6a2f6f0a1c11",
  "/app/settings/billing?interval=yearly",
  "/accept-invitation/aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0cD",
];

const refused = [
  // Another page of ours.
  "/",
  "/pricing",
  "/application",
  "/accept-invitation",
  "/accept-invitation/abc/more",
  "/confirm-email?token=t",
  "/api/auth/sign-out",
  "/reset-password?token=t",
  // Paths that resolve or decode out of an allowed one.
  "/app/../api/auth/sign-out",
  "/app/%2e%2e/api/auth/sign-out",
  "/app/..%2fapi/auth/sign-out",
  "/app/%252e%252e/api/auth/sign-out",
  "/app/..%5capi/auth/sign-out",
  "/accept-invitation/..%2f..%2fapi%2fauth%2fsign-out",
  // Another site.
  "https://evil.example/app",
  "//evil.example/app",
  "/\\evil.example/app",
  "\\\\evil.example/app",
  "/\t/evil.example/app",
  "/%2fevil.example/app",
  "/%5cevil.example/app",
  "javascript:alert(1)",
  "",
];

describe("confirmationPage", () => {
  it("opens an app page or an invitation, directly or behind /sign-in", () => {
    for (const page of allowed) {
      expect(confirmationPage(page)).toBe(page);
      expect(confirmationPage(inSignIn(page))).toBe(page);
    }
  });

  it("opens the app's start page for anything else", () => {
    for (const page of refused) {
      expect(confirmationPage(page), page).toBe("/app");
      expect(confirmationPage(inSignIn(page)), page).toBe("/app");
    }
    // /sign-in is unwrapped once.
    expect(confirmationPage(inSignIn(inSignIn("/app/receipts")))).toBe("/app");
    for (const page of [undefined, null, ["/app/receipts"]]) {
      expect(confirmationPage(page)).toBe("/app");
    }
  });
});

describe("confirmationCallback", () => {
  it("leaves the links we make alone", () => {
    for (const callback of ["/sign-in", "/sign-in?link=1", ...allowed]) {
      expect(confirmationCallback(callback)).toBe(callback);
    }
    const invitation = inSignIn("/accept-invitation/abc");
    expect(confirmationCallback(invitation)).toBe(invitation);
  });

  it("keeps nothing of /sign-in's query but the notice and an allowed page", () => {
    for (const page of refused) {
      expect(confirmationCallback(page), page).toBe("/app");
      expect(confirmationCallback(inSignIn(page)), page).toBe("/sign-in?link=1");
    }
    expect(confirmationCallback("/sign-in?error=x&provider=google&verified=1&link=9")).toBe(
      "/sign-in?link=1",
    );
  });
});
