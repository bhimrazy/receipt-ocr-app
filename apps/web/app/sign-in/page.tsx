import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { AuthLayout, AuthNotConfiguredCard } from "@/components/auth/auth-layout";
import { CheckEmail } from "@/components/auth/check-email";
import { CredentialsForm, type SocialProvider } from "@/components/auth/credentials-form";
import { authEnabled, authEnv } from "@/lib/env";
import {
  callbackNotice,
  CHANGE_EMAIL_NOTICE,
  connectAfterSignIn,
  isConnectPage,
  isSocialProviderId,
  USED_LINK_NOTICE,
} from "@/components/auth/sign-in-notices";
import { callbackErrorMessage } from "@/lib/auth-errors";
import { CHANGE_EMAIL_PAGE, DEFAULT_REDIRECT, safeRedirect } from "@/lib/redirect";
import { getSession } from "@/lib/session";
import { signUpInThisBrowser } from "@/lib/sign-up-browser";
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
  usedLink,
  redirectTo,
}: {
  explained: React.ReactNode | null;
  reset: unknown;
  verified: unknown;
  usedLink: boolean;
  redirectTo: string;
}): Notice | undefined {
  // Arrived from a Google, GitHub or confirmation-link redirect: read out on arrival.
  if (explained) return { kind: "info", message: explained, focus: true };
  if (reset)
    return { kind: "success", message: "Password updated. Sign in with your new password." };
  if (verified) return { kind: "success", message: "Email confirmed. Sign in to continue." };
  if (usedLink) return { kind: "info", message: USED_LINK_NOTICE, focus: true };
  if (redirectTo === CHANGE_EMAIL_PAGE) {
    return { kind: "info", message: CHANGE_EMAIL_NOTICE, focus: true };
  }
  if (redirectTo.startsWith("/accept-invitation/")) {
    return {
      kind: "info",
      message:
        "Sign in to accept your invitation. No account yet? Create one with the email address the invitation was sent to.",
    };
  }
  return undefined;
}

const badLinkReason = (code: string | undefined) => {
  if (code === "TOKEN_EXPIRED") return "expired" as const;
  return code === "INVALID_TOKEN" ? ("broken" as const) : null;
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    redirect?: string | string[];
    reset?: string | string[];
    verified?: string | string[];
    error?: string | string[];
    provider?: string | string[];
    link?: string | string[];
  }>;
}) {
  const { redirect, reset, verified, error, provider, link } = await searchParams;
  const code = Array.isArray(error) ? error[0] : error;
  const providerId = Array.isArray(provider) ? provider[0] : provider;
  const requested = safeRedirect(redirect);
  // A new account can't finish an email change, and would take the new address.
  const changingEmail = requested === CHANGE_EMAIL_PAGE;
  const explained = callbackNotice(code, providerId, !changingEmail);
  // After "isn't connected yet", sign-in opens the Connect button unless a page was asked for.
  // A Connect page left by an earlier try gives way to the provider just used.
  const redirectTo =
    code?.toLowerCase() === "account_not_linked" &&
    (requested === DEFAULT_REDIRECT || isConnectPage(requested)) &&
    isSocialProviderId(providerId)
      ? connectAfterSignIn(providerId)
      : requested;

  // Nothing to do here if you're already signed in.
  if (await getSession()) nextRedirect(redirectTo);

  // A confirmation link that failed in the browser that signed up: send another one from here,
  // without the password. Only what this browser's own cookie holds is shown.
  const badLink = badLinkReason(code);
  const signUp = badLink ? await signUpInThisBrowser() : null;
  if (badLink && signUp) {
    return (
      <AuthLayout subtitle="One step left to finish creating your account.">
        <CheckEmail
          callbackURL={signUp.callbackURL}
          email={signUp.email}
          reason={badLink}
          redirectTo={signUp.redirectTo}
        />
      </AuthLayout>
    );
  }

  const providers = [authEnv.google ? "google" : null, authEnv.github ? "github" : null].filter(
    Boolean,
  ) as SocialProvider[];

  return (
    <AuthLayout subtitle="Sign in to upload receipts, check what was scanned and export a CSV.">
      {authEnabled ? (
        <CredentialsForm
          initialError={explained ? undefined : callbackErrorMessage(error)}
          mode="sign-in"
          notice={signInNotice({
            explained,
            reset,
            verified,
            usedLink: Boolean(link) && !code,
            redirectTo,
          })}
          providers={providers}
          redirectTo={redirectTo}
          signUpLink={!changingEmail}
        />
      ) : (
        <AuthNotConfiguredCard />
      )}
    </AuthLayout>
  );
}
