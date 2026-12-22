import { describe, expect, it } from "vitest";
import {
  openSignUpProof,
  sealSignUpProof,
  SIGNUP_PROOF_COOKIE,
  SIGNUP_PROOF_SECONDS,
} from "@/lib/signup-proof";

const key = "unit-test-secret-0123456789abcdef0123456789";
const proof = { email: " Owner@Example.com ", name: "Owner", passwordHash: "scrypt$abc" };
const cookie = (value: string) => `other=1; ${SIGNUP_PROOF_COOKIE}=${value}`;

describe("sign-up proof", () => {
  it("round-trips the sealed address, name and hash", async () => {
    const sealed = await sealSignUpProof(key, proof);
    expect(sealed).not.toContain("Owner");
    expect(await openSignUpProof(cookie(sealed), key)).toEqual({
      email: "owner@example.com",
      name: "Owner",
      passwordHash: "scrypt$abc",
    });
  });

  it("counts a missing, expired, tampered or foreign-key proof as none", async () => {
    const now = Date.now();
    const expired = await sealSignUpProof(key, proof, now - SIGNUP_PROOF_SECONDS * 1000 - 1);
    const sealed = await sealSignUpProof(key, proof);
    const tampered = `${sealed.slice(0, -2)}${sealed.endsWith("00") ? "11" : "00"}`;
    expect(await openSignUpProof(undefined, key)).toBeNull();
    expect(await openSignUpProof("other=1", key)).toBeNull();
    expect(await openSignUpProof(cookie(expired), key)).toBeNull();
    expect(await openSignUpProof(cookie(tampered), key)).toBeNull();
    expect(await openSignUpProof(cookie(sealed), `${key}-rotated`)).toBeNull();
  });

  it("caps the name so the cookie stays small", async () => {
    const sealed = await sealSignUpProof(key, { ...proof, name: "x".repeat(5000) });
    expect(sealed.length).toBeLessThan(1500);
    expect((await openSignUpProof(cookie(sealed), key))?.name).toHaveLength(80);
  });
});
