import "server-only";
import { headers } from "next/headers";
import { auth, authEnabled } from "./auth";
import { confirmationPage } from "./confirmation-return";
import { requireEmailVerification } from "./env";
import { openSignUpProof } from "./signup-proof";

/**
 * The sign-up this browser holds a valid proof for, or null. Reads the cookie alone, never the
 * database, so it can't tell whether the address has an account.
 */
export async function signUpInThisBrowser() {
  if (!authEnabled || !requireEmailVerification) return null;
  const { secretConfig } = await auth.$context;
  const proof = await openSignUpProof((await headers()).get("cookie"), secretConfig);
  if (!proof) return null;
  return {
    email: proof.email,
    callbackURL: proof.returnTo,
    redirectTo: confirmationPage(proof.returnTo),
  };
}
