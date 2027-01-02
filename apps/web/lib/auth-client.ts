"use client";

import { adminClient, organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";
import { NETWORK_ERROR, settle, UNEXPECTED_ERROR } from "./api-request";
import { authErrorMessage } from "./auth-errors";
import { withRetryAfter } from "./retry-after";
import { clearSharedFiles } from "./share-target";
import { clearSignedInHint } from "./signed-in-hint";

/**
 * Browser auth client. Uses only public configuration — the base URL is
 * inferred from the current origin, so no server secrets leak client-side.
 */
export const authClient = createAuthClient({
  // No twoFactorPage: the sign-in form routes to /sign-in/two-factor itself.
  plugins: [organizationClient(), adminClient(), twoFactorClient(), passkeyClient()],
  fetchOptions: { onResponse: ({ response }) => withRetryAfter(response) },
});

/**
 * Whether a refused sign-out leaves the session in place. Better Auth's /sign-out answers 200 even
 * without a session, so a 4xx comes from a check in front of it; only a request that never landed,
 * a server error or the rate limiter (which keeps the session and asks for a retry) count as
 * failures. Treating every other 4xx as signed out keeps a user from being stuck behind it.
 */
function signOutFailed(error: { code?: string; status: number }): boolean {
  return (
    error.code === NETWORK_ERROR ||
    error.code === UNEXPECTED_ERROR ||
    error.status === 429 ||
    error.status >= 500
  );
}

/**
 * Signs out, then drops the landing-page hint cookie and any receipts shared to the app. Both
 * stay while the sign-out failed, since the user is then still signed in.
 */
export async function signOutAndClearHint(): Promise<{ error: string | null }> {
  const { error } = await settle(authClient.signOut());
  if (error && signOutFailed(error)) return { error: authErrorMessage(error) };
  clearSignedInHint();
  await clearSharedFiles();
  return { error: null };
}

export const { signIn, signUp, signOut, useSession } = authClient;
