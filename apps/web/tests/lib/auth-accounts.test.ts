import { APIError } from "better-auth/api";
import { describe, expect, it, vi } from "vitest";
import { socialProviderOptions } from "@/lib/auth-accounts";

const google = { clientId: "g-id", clientSecret: "g-secret" };

type Deps = Parameters<typeof socialProviderOptions>[1];
const setup = (over: Partial<Deps> = {}) => {
  const deps = {
    required: true,
    connecting: vi.fn(async () => false),
    existingOnly: vi.fn(async () => false),
    findLink: vi.fn<Deps["findLink"]>(async () => null),
    replaceUnverified: vi.fn(async () => {}),
    ...over,
  };
  return { deps, options: socialProviderOptions({ google }, deps).google! };
};
const confirmed = { email: "a@example.com", emailVerified: true, providerAccountId: "g1" };
const unconfirmed = { ...confirmed, emailVerified: false };

describe("socialProviderOptions", () => {
  it("configures only the providers that have credentials", () => {
    const { deps } = setup();
    const options = socialProviderOptions({ google }, deps);
    expect(Object.keys(options)).toEqual(["google"]);
    expect(options.google).toMatchObject({ ...google, requireEmailVerification: true });
  });

  it("passes along the account id Google and GitHub each use", () => {
    const { options } = setup();
    expect(options.mapProfileToUser({ sub: "g1" })).toEqual({ providerAccountId: "g1" });
    expect(options.mapProfileToUser({ id: 42 })).toEqual({ providerAccountId: "42" });
  });

  it("refuses an address the provider hasn't confirmed, unless it says so with a plain true", async () => {
    const { deps, options } = setup();
    for (const emailVerified of [false, "false", undefined] as boolean[]) {
      const refused = options.getAccountFields({}, { ...unconfirmed, emailVerified });
      await expect(refused).rejects.toBeInstanceOf(APIError);
      await expect(refused).rejects.toMatchObject({ body: { code: "email_not_verified" } });
    }
    expect(deps.replaceUnverified).not.toHaveBeenCalled();
  });

  it("offers a confirmed provider address the unused unconfirmed account", async () => {
    const { deps, options } = setup();
    await expect(
      options.getAccountFields({}, { ...confirmed, email: " A@Example.com " }),
    ).resolves.toBeUndefined();
    expect(deps.findLink).toHaveBeenCalledWith("google", "g1");
    expect(deps.replaceUnverified).toHaveBeenCalledWith("a@example.com");
  });

  it("lets a provider account linked to a confirmed user continue and replaces nothing", async () => {
    const { deps, options } = setup({ findLink: async () => ({ emailVerified: true }) });
    await expect(options.getAccountFields({}, confirmed)).resolves.toBeUndefined();
    await expect(options.getAccountFields({}, unconfirmed)).resolves.toBeUndefined();
    expect(deps.replaceUnverified).not.toHaveBeenCalled();
  });

  it("never replaces when the provider account is linked to an unconfirmed user", async () => {
    const { deps, options } = setup({ findLink: async () => ({ emailVerified: false }) });
    await expect(options.getAccountFields({}, confirmed)).resolves.toBeUndefined();
    await expect(options.getAccountFields({}, unconfirmed)).rejects.toBeInstanceOf(APIError);
    expect(deps.replaceUnverified).not.toHaveBeenCalled();
  });

  it("creates no account on the way to finishing an email change, with confirmation on or off", async () => {
    for (const required of [true, false]) {
      const { deps, options } = setup({ required, existingOnly: async () => true });
      for (const info of [confirmed, unconfirmed, { ...confirmed, providerAccountId: undefined }]) {
        await expect(options.getAccountFields({}, info)).rejects.toMatchObject({
          body: { code: "provider_account_unknown" },
        });
      }
      expect(deps.replaceUnverified).not.toHaveBeenCalled();
      const linked = setup({
        required,
        existingOnly: async () => true,
        findLink: async () => ({ emailVerified: true }),
      });
      await expect(linked.options.getAccountFields({}, unconfirmed)).resolves.toBeUndefined();
    }
    const connecting = setup({ connecting: async () => true, existingOnly: async () => true });
    await expect(connecting.options.getAccountFields({}, confirmed)).resolves.toBeUndefined();
  });

  it("does nothing while connecting from Settings or when confirmation isn't required", async () => {
    for (const over of [{ connecting: async () => true }, { required: false }]) {
      const { deps, options } = setup(over);
      await expect(options.getAccountFields({}, unconfirmed)).resolves.toBeUndefined();
      await expect(options.getAccountFields({}, confirmed)).resolves.toBeUndefined();
      expect(options.requireEmailVerification).toBe(deps.required);
      expect(deps.replaceUnverified).not.toHaveBeenCalled();
    }
  });
});
