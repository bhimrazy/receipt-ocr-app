"use client";

import { adminClient, organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";
import { settle } from "./api-request";
import { authErrorMessage } from "./auth-errors";
import { clearSharedFiles } from "./share-target";
import { clearSignedInHint } from "./signed-in-hint";

/**
 * Browser auth client. Uses only public configuration — the base URL is
 * inferred from the current origin, so no server secrets leak client-side.
 */
export const authClient = createAuthClient({
  // No twoFactorPage: the sign-in form routes to /sign-in/two-factor itself.
  plugins: [organizationClient(), adminClient(), twoFactorClient(), passkeyClient()],
});

/**
 * Signs out, then drops the landing-page hint cookie and any receipts shared to the app. Both
 * stay while the sign-out isn't confirmed, since the user is then still signed in.
 */
export async function signOutAndClearHint(): Promise<{ error: string | null }> {
  const { error } = await settle(authClient.signOut());
  if (error) return { error: authErrorMessage(error) };
  clearSignedInHint();
  await clearSharedFiles();
  return { error: null };
}

export const { signIn, signUp, signOut, useSession } = authClient;
