import { describe, expect, it } from "vitest";
import { socialProviderOptions } from "@/lib/auth-accounts";

describe("socialProviderOptions", () => {
  it("asks every configured provider for a confirmed address and leaves the rest out", () => {
    const google = { clientId: "g-id", clientSecret: "g-secret" };
    expect(socialProviderOptions({ google }, true)).toEqual({
      google: { ...google, requireEmailVerification: true },
    });
  });

  it("follows the deployment's verification setting", () => {
    const github = { clientId: "h-id", clientSecret: "h-secret" };
    expect(socialProviderOptions({ github }, false).github?.requireEmailVerification).toBe(false);
  });
});
