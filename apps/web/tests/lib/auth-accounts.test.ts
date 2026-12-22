import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";
import { socialProviderOptions } from "@/lib/auth-accounts";

const google = { clientId: "g-id", clientSecret: "g-secret" };

describe("socialProviderOptions", () => {
  it("configures only the providers that have credentials", () => {
    const options = socialProviderOptions(
      { google },
      { required: true, replaceUnverified: vi.fn() },
    );
    expect(Object.keys(options)).toEqual(["google"]);
    expect(options.google).toMatchObject({ ...google, requireEmailVerification: true });
  });

  it("refuses an unconfirmed provider address before anything is looked up", async () => {
    const replaceUnverified = vi.fn();
    const { google: options } = socialProviderOptions(
      { google },
      { required: true, replaceUnverified },
    );
    const refused = options!.getAccountFields({}, { email: "a@example.com", emailVerified: false });
    await expect(refused).rejects.toBeInstanceOf(APIError);
    await expect(refused).rejects.toMatchObject({ body: { code: "email_not_verified" } });
    expect(replaceUnverified).not.toHaveBeenCalled();
  });

  it("offers a confirmed provider address the unused unconfirmed account", async () => {
    const replaceUnverified = vi.fn(async () => {});
    const { google: options } = socialProviderOptions(
      { google },
      { required: true, replaceUnverified },
    );
    await expect(
      options!.getAccountFields({}, { email: " A@Example.com ", emailVerified: true }),
    ).resolves.toBeUndefined();
    expect(replaceUnverified).toHaveBeenCalledWith("a@example.com");
  });

  it("changes nothing when the deployment doesn't require confirmation", async () => {
    const replaceUnverified = vi.fn();
    const { google: options } = socialProviderOptions(
      { google },
      { required: false, replaceUnverified },
    );
    await expect(
      options!.getAccountFields({}, { email: "a@example.com", emailVerified: false }),
    ).resolves.toBeUndefined();
    expect(options!.requireEmailVerification).toBe(false);
    expect(replaceUnverified).not.toHaveBeenCalled();
  });
});
