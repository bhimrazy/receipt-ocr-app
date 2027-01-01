import Link from "next/link";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { authLinkClass } from "./auth-field";
import type { SocialProvider } from "./credentials-form";

const providerNames: Record<SocialProvider, string> = { google: "Google", github: "GitHub" };

const link = cn(authLinkClass, "underline");

export const isSocialProviderId = (value: string | undefined): value is SocialProvider =>
  value === "google" || value === "github";

/**
 * Codes a Google, GitHub or confirmation-link redirect brings back to /sign-in that are
 * explained above the form instead of shown as an error. Null for any other code. `canSignUp` is
 * false when only an existing account can continue.
 */
export function callbackNotice(
  code: string | undefined,
  provider: string | undefined,
  canSignUp = true,
): React.ReactNode | null {
  const known = isSocialProviderId(provider) ? provider : null;
  const name = known ? providerNames[known] : null;
  switch (code?.toLowerCase()) {
    case "account_not_linked":
      return (
        <>
          <p>
            {name
              ? `${name} isn't connected to your ReceiptOCR account yet. If you've signed in before, sign in the same way, then connect ${name} in Settings, Security.`
              : "That sign-in option isn't connected to your ReceiptOCR account yet. If you've signed in before, sign in the same way, then connect it in Settings, Security."}
          </p>
          <p className="mt-1">
            Never signed in, or can&apos;t remember how?{" "}
            <Link className={link} href="/forgot-password">
              Set a password by email
            </Link>
            , then sign in with it.
          </p>
        </>
      );
    case "email_not_verified":
      return (
        <p>
          {name ?? "Your sign-in provider"} says your email address isn&apos;t confirmed.{" "}
          {known === "github" ? (
            <>
              Confirm it in your{" "}
              <a
                className={link}
                href="https://github.com/settings/emails"
                rel="noreferrer"
                target="_blank"
              >
                GitHub email settings
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              , then continue with GitHub again.
            </>
          ) : (
            <>
              Confirm it with {name ?? "them"}, then continue with {name ?? "that option"} again.
            </>
          )}
          {canSignUp ? (
            <>
              {" "}
              Or{" "}
              <Link className={link} href="/sign-up">
                create an account with your email
              </Link>
              .
            </>
          ) : null}
        </p>
      );
    // Only on the way to finishing an email change (PROVIDER_ACCOUNT_UNKNOWN).
    case "provider_account_unknown":
      return (
        <p>
          That {name ? `${name} ` : ""}account isn&apos;t connected to a ReceiptOCR account. Sign in
          the way you usually do to continue changing your email.
        </p>
      );
    case "token_expired":
      return <p>This confirmation link has expired. Sign in and we&apos;ll email you a new one.</p>;
    default:
      return null;
  }
}

/** For someone sent here by an email-change link, who has to sign in to continue. */
export const CHANGE_EMAIL_NOTICE = (
  <>
    <p>Sign in to continue changing your email. Use your current address, not the new one.</p>
    <p className="mt-1">Didn&apos;t ask for this? Close this page and nothing changes.</p>
  </>
);

/** For a confirmation link that was already used, opened where nobody is signed in. */
export const USED_LINK_NOTICE =
  "This email is already confirmed. Sign in to continue. If you chose a password on another device, use that one.";

/** Where a sign-in that followed "isn't connected yet" goes, unless a page was already asked for. */
export const connectAfterSignIn = (provider: SocialProvider) =>
  `/app/settings/security?connect=${provider}#sign-in-methods-heading`;

/** Whether a return page is one `connectAfterSignIn` made, for either provider. */
export const isConnectPage = (path: string) =>
  path === connectAfterSignIn("google") || path === connectAfterSignIn("github");
