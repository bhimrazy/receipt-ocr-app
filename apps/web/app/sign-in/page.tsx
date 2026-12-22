import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { AuthLayout, AuthNotConfiguredCard } from "@/components/auth/auth-layout";
import { CredentialsForm, type SocialProvider } from "@/components/auth/credentials-form";
import { authEnabled, authEnv } from "@/lib/env";
import {
  callbackNotice,
  connectAfterSignIn,
  isSocialProviderId,
} from "@/components/auth/sign-in-notices";
import { callbackErrorMessage } from "@/lib/auth-errors";
import { DEFAULT_REDIRECT, safeRedirect } from "@/lib/redirect";
import { getSession } from "@/lib/session";
import { redirect as nextRedirect } from "next/navigation";

export const metadata: Metadata = pageMetadata({
  title: "Sign in",
  description: "Sign in to ReceiptOCR to upload receipts, check what was scanned and export a CSV.",
  path: "/sign-in",
  index: false,
});

type Notice = { kind: "success" | "info"; message: React.ReactNode; focus?: boolean };

function signInNotice({
  explained,
  reset,
  verified,
  redirectTo,
}: {
  explained: React.ReactNode | null;
  reset: unknown;
  verified: unknown;
  redirectTo: string;
}): Notice | undefined {
  // Arrived from a Google, GitHub or confirmation-link redirect: read out on arrival.
  if (explained) return { kind: "info", message: explained, focus: true };
  if (reset)
    return { kind: "success", message: "Password updated. Sign in with your new password." };
  if (verified) return { kind: "success", message: "Email confirmed. Sign in to continue." };
  if (redirectTo.startsWith("/accept-invitation/")) {
    return {
      kind: "info",
      message:
        "Sign in to accept your invitation. No account yet? Create one with the email address the invitation was sent to.",
    };
  }
  return undefined;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    redirect?: string | string[];
    reset?: string | string[];
    verified?: string | string[];
    error?: string | string[];
    provider?: string | string[];
  }>;
}) {
  const { redirect, reset, verified, error, provider } = await searchParams;
  const code = Array.isArray(error) ? error[0] : error;
  const providerId = Array.isArray(provider) ? provider[0] : provider;
  const explained = callbackNotice(code, providerId);
  const requested = safeRedirect(redirect);
  // After "isn't connected yet", sign-in opens the Connect button unless a page was asked for.
  const redirectTo =
    code?.toLowerCase() === "account_not_linked" &&
    requested === DEFAULT_REDIRECT &&
    isSocialProviderId(providerId)
      ? connectAfterSignIn(providerId)
      : requested;

  // Nothing to do here if you're already signed in.
  if (await getSession()) nextRedirect(redirectTo);

  const providers = [authEnv.google ? "google" : null, authEnv.github ? "github" : null].filter(
    Boolean,
  ) as SocialProvider[];

  return (
    <AuthLayout subtitle="Sign in to upload receipts, check what was scanned and export a CSV.">
      {authEnabled ? (
        <CredentialsForm
          initialError={explained ? undefined : callbackErrorMessage(error)}
          mode="sign-in"
          notice={signInNotice({ explained, reset, verified, redirectTo })}
          providers={providers}
          redirectTo={redirectTo}
        />
      ) : (
        <AuthNotConfiguredCard />
      )}
    </AuthLayout>
  );
}
