import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { parseCookies } from "better-auth/cookies";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { confirmationCallback } from "./confirmation-return";
import { DISPLAY_NAME_MAX } from "./display-name";

/**
 * What a browser typed when it signed up (or entered the right password for an account whose
 * address isn't confirmed yet), sealed into an httpOnly cookie. A confirmation link opened in that
 * browser hands the account to that password and name, whoever created the row; anywhere else
 * the link leads to /confirm-email, where the inbox owner chooses one.
 *
 * `__Host-` so a sibling subdomain can't plant one; the purpose claim so no other payload sealed
 * with the auth secret passes as one. A missing, expired, tampered or other-address proof only
 * means "choose a password".
 */
export const SIGNUP_PROOF_COOKIE = "__Host-signup-proof";
const PURPOSE = "signup-proof";
export const SIGNUP_PROOF_SECONDS = 24 * 60 * 60;

/** Better Auth's `secretConfig`: one secret, or versioned secrets for rotation. */
export type SealKey = Parameters<typeof symmetricEncrypt>[0]["key"];

export interface SignUpProof {
  email: string;
  name: string;
  passwordHash: string;
  /** The page sign-up asked to return to (its `callbackURL`), as `confirmationCallback` allows it. */
  returnTo: string;
}

const RETURN_TO_MAX = 512;

const sealedReturnTo = (value: unknown) =>
  confirmationCallback(
    typeof value === "string" && value.length <= RETURN_TO_MAX ? value : undefined,
  );

export function sealSignUpProof(
  key: SealKey,
  proof: Omit<SignUpProof, "returnTo"> & { returnTo?: string },
  now = Date.now(),
) {
  return symmetricEncrypt({
    key,
    data: JSON.stringify({
      purpose: PURPOSE,
      email: proof.email.trim().toLowerCase(),
      // Keeps the cookie well under 4 KB; the account applies its own name rules on save.
      name: proof.name.slice(0, DISPLAY_NAME_MAX),
      passwordHash: proof.passwordHash,
      returnTo: sealedReturnTo(proof.returnTo),
      exp: now + SIGNUP_PROOF_SECONDS * 1000,
    }),
  });
}

/** The proof this browser holds, or null when it has none that is valid now. */
export async function openSignUpProof(
  cookieHeader: string | null | undefined,
  key: SealKey,
  now = Date.now(),
): Promise<SignUpProof | null> {
  const sealed = cookieHeader ? parseCookies(cookieHeader).get(SIGNUP_PROOF_COOKIE) : undefined;
  if (!sealed) return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(await symmetricDecrypt({ key, data: sealed })) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { purpose, email, name, passwordHash, returnTo, exp } = claims;
  if (purpose !== PURPOSE || typeof exp !== "number" || exp <= now) return null;
  if (typeof email !== "string" || typeof name !== "string" || typeof passwordHash !== "string") {
    return null;
  }
  return { email, name, passwordHash, returnTo: sealedReturnTo(returnTo) };
}

export const signUpProofCookie = {
  name: SIGNUP_PROOF_COOKIE,
  options: {
    httpOnly: true,
    secure: true,
    // Lax: the confirmation link is a top-level navigation from a mail client.
    sameSite: "lax",
    path: "/",
    maxAge: SIGNUP_PROOF_SECONDS,
  },
} as const;

/**
 * Set by the /confirm-email action around its `verifyEmail` call. The verification hook reads
 * the chosen password from here, and `tookOver` is the only signal that the account was handed
 * over: Better Auth answers the same for a link whose account was already confirmed.
 */
export interface ConfirmClaim {
  password: string;
  name?: string;
  tookOver: boolean;
}

export const confirmClaim = new AsyncLocalStorage<ConfirmClaim>();
