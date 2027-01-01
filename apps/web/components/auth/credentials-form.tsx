"use client";

import { GitHubIcon } from "@/components/github-icon";
import { Button } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Fingerprint, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authErrorMessage, passkeyErrorMessage, THROWAWAY_EMAIL } from "@/lib/auth-errors";
import { separateNextVisits } from "@/components/consent/visitor-analytics";
import { Turnstile, useTurnstile } from "@/components/turnstile";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { DISPLAY_NAME_MAX } from "@/lib/display-name";
import { DEFAULT_REDIRECT } from "@/lib/redirect";
import { readSignals } from "@/lib/consent/state";
import { entryToSend, type SignUpEntry } from "@/lib/sign-up-entry";
import {
  AuthDivider,
  AuthError,
  AuthField,
  AuthHeading,
  AuthNotice,
  EmailField,
  MistakeHelp,
  authCardClass,
  authFooterClass,
  authLinkClass,
} from "./auth-field";
import { CheckEmail } from "./check-email";
import { PasswordField } from "./password-field";

export type SocialProvider = "google" | "github";

const providerNames: Record<SocialProvider, string> = { google: "Google", github: "GitHub" };

function GoogleIcon() {
  return (
    <svg aria-hidden className="size-4" viewBox="0 0 24 24">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84Z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.16-3.16A10.97 10.97 0 0 0 12 1 11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"
        fill="#EA4335"
      />
    </svg>
  );
}

const providerIcons: Record<SocialProvider, React.ComponentType> = {
  google: GoogleIcon,
  github: GitHubIcon,
};

type FormError = { message: string; signInInstead?: boolean; field?: "email" };

const subscribeNever = () => () => {};

export function CredentialsForm({
  mode,
  providers,
  redirectTo = DEFAULT_REDIRECT,
  notice,
  initialError,
  freeAllowance,
  entry,
  productUpdates = false,
  supportEmail,
  signUpLink = true,
}: {
  mode: "sign-in" | "sign-up";
  /** The free plan's saved daily limit, shown on sign-up. */
  /** The Free plan's allowance in words ("20 scans a day, up to 100 a month"). */
  freeAllowance?: string;
  providers: SocialProvider[];
  /** Where to land after auth succeeds, e.g. back to an invite accept page. */
  redirectTo?: string;
  /** Shown above the form: a confirmation (password reset) or context (invitation). */
  notice?: { message: React.ReactNode; kind: "success" | "info"; focus?: boolean };
  /** Error carried in the URL from an OAuth or email-confirmation redirect. */
  initialError?: string;
  /** Sign-up only: the page that sent the visitor here, kept for the `signed_up` event. */
  entry?: SignUpEntry;
  /** Sign-up only: offer the unticked product-updates box (the newsletter is configured). */
  productUpdates?: boolean;
  /** Sign-up only: who to write to when an address is refused by mistake. */
  supportEmail?: string;
  /** Sign-in only: false where a new account wouldn't help. */
  signUpLink?: boolean;
}) {
  const router = useRouter();
  const turnstile = useTurnstile();
  // False on the server and during hydration, true once handlers are attached (e2e waits on it).
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [updates, setUpdates] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [callbackError, setCallbackError] = useState(initialError);
  const [pending, setPending] = useState<"credentials" | "passkey" | SocialProvider | null>(null);
  const [checkEmail, setCheckEmail] = useState<"sign-up" | "sign-in" | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  const focusNotice = Boolean(notice?.focus);

  // A status already on screen at page load isn't announced, so a redirect's notice takes focus.
  useEffect(() => {
    if (focusNotice) noticeRef.current?.focus();
  }, [focusNotice]);

  // Back from "check your email" to use a different address: that field is the one to change.
  useEffect(() => {
    if (checkEmail || !returning.current) return;
    returning.current = false;
    emailRef.current?.focus();
    emailRef.current?.select();
  }, [checkEmail]);

  const isSignUp = mode === "sign-up";
  const redirectQuery =
    redirectTo === DEFAULT_REDIRECT ? "" : `?redirect=${encodeURIComponent(redirectTo)}`;
  // Confirmation links and OAuth failures return through /sign-in: it forwards a signed-in user
  // to `redirectTo` and shows any `?error=` code Better Auth appends. `link=1` lets it explain a
  // confirmation link that was already used.
  const callbackURL = `/sign-in?link=1${redirectQuery.replace("?", "&")}`;

  /** The page that sent the visitor, unless their browser asks not to be measured (GPC or DNT). */
  function entryField(): { entry?: SignUpEntry } {
    return entryToSend(
      entry,
      isSignUp,
      readSignals(navigator as Navigator & { globalPrivacyControl?: unknown }),
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCallbackError(undefined);
    if (turnstile.blocker) {
      if (!turnstile.broken) setError({ message: turnstile.blocker });
      return;
    }
    setPending("credentials");
    const trimmedEmail = email.trim();
    if (isSignUp) {
      const { data, error: authError } = await settle(
        authClient.signUp.email({
          name: name.trim(),
          email: trimmedEmail,
          password,
          callbackURL,
          // Read by the sign-up hook, which mails a confirmation link; the box alone subscribes nobody.
          ...(productUpdates && updates ? { newsletter: true } : {}),
          ...entryField(),
          fetchOptions: turnstile.fetchOptions,
        } as Parameters<typeof authClient.signUp.email>[0]),
      );
      separateNextVisits();
      turnstile.reset();
      if (authError) {
        const wrongEmail = authError.code === THROWAWAY_EMAIL.code;
        setError({
          message: authErrorMessage(authError),
          signInInstead: authError.code?.startsWith("USER_ALREADY_EXISTS"),
          field: wrongEmail ? "email" : undefined,
        });
        if (wrongEmail) emailRef.current?.focus();
        setPending(null);
        return;
      }
      // No session token: the address has to be confirmed first (production).
      if (!data?.token) {
        setPending(null);
        setCheckEmail("sign-up");
        return;
      }
    } else {
      const { data, error: authError } = await settle(
        authClient.signIn.email({
          email: trimmedEmail,
          password,
          // Also the target of the confirmation link Better Auth emails to unconfirmed accounts.
          callbackURL,
          fetchOptions: turnstile.fetchOptions,
        }),
      );
      turnstile.reset();
      if (authError) {
        setPending(null);
        // Better Auth has already emailed a fresh confirmation link (sendOnSignIn).
        if (authError.code === "EMAIL_NOT_VERIFIED") {
          setCheckEmail("sign-in");
          return;
        }
        setError({ message: authErrorMessage(authError) });
        return;
      }
      // Accounts with an authenticator app: the password step passed, now the code.
      if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
        router.push(`/sign-in/two-factor${redirectQuery}`);
        return;
      }
      // With a callbackURL, Better Auth's client navigates there itself (a full page load).
      if (data?.redirect) return;
    }
    router.push(redirectTo);
    router.refresh();
  }

  // Passkey autofill: browsers that support it offer saved passkeys in the email field.
  useEffect(() => {
    if (isSignUp || typeof window === "undefined" || !window.PublicKeyCredential) return;
    let live = true;
    void PublicKeyCredential.isConditionalMediationAvailable?.().then(async (available) => {
      if (!available || !live) return;
      const { error: autofillError } = await settle(authClient.signIn.passkey({ autoFill: true }));
      // Aborted when the button starts its own prompt, or simply never used: stay quiet.
      if (!autofillError && live) {
        router.push(redirectTo);
        router.refresh();
      }
    });
    return () => {
      live = false;
    };
  }, [isSignUp, redirectTo, router]);

  async function handlePasskey() {
    setError(null);
    setCallbackError(undefined);
    setPending("passkey");
    const { error: passkeyError } = await settle(authClient.signIn.passkey());
    if (passkeyError) {
      setPending(null);
      setError({ message: passkeyErrorMessage(passkeyError) });
      return;
    }
    router.push(redirectTo);
    router.refresh();
  }

  async function handleSocial(provider: SocialProvider) {
    setError(null);
    setCallbackError(undefined);
    setPending(provider);
    const { error: authError } = await settle(
      authClient.signIn.social({
        provider,
        callbackURL: redirectTo,
        // The provider's name lets /sign-in say which one isn't connected or confirmed.
        errorCallbackURL: `/sign-in${redirectQuery}${redirectQuery ? "&" : "?"}provider=${provider}`,
        ...(entryField().entry ? { additionalData: { entry } } : {}),
      }),
    );
    if (authError) {
      setError({ message: authErrorMessage(authError) });
      setPending(null);
    }
  }

  if (checkEmail) {
    return (
      <CheckEmail
        callbackURL={callbackURL}
        email={email.trim()}
        onBack={() => {
          returning.current = true;
          setCheckEmail(null);
          // A new sign-up keeps what was typed; only the address changes.
          if (checkEmail === "sign-in") setPassword("");
        }}
        reason={checkEmail}
        redirectTo={redirectTo}
      />
    );
  }

  const busy = pending !== null;
  const emailError =
    error?.field === "email" ? (
      <>
        {error.message} <MistakeHelp supportEmail={supportEmail} />
      </>
    ) : undefined;
  // One slot under the submit button for every other error, so showing or clearing one never moves
  // the buttons above it. A submit clears the callback error before it can set its own.
  const shownError: FormError | null = emailError
    ? null
    : (error ?? (callbackError ? { message: callbackError } : null));
  const switchHref = isSignUp ? `/sign-in${redirectQuery}` : `/sign-up${redirectQuery}`;

  return (
    <div className={authCardClass}>
      <AuthHeading title={isSignUp ? "Create your account" : "Sign in to ReceiptOCR"}>
        {isSignUp && freeAllowance !== undefined
          ? `Free plan: ${freeAllowance}. No card needed.`
          : undefined}
      </AuthHeading>
      {notice ? (
        <div
          className="mt-5 focus:outline-none"
          ref={noticeRef}
          tabIndex={notice.focus ? -1 : undefined}
        >
          <AuthNotice kind={notice.kind}>{notice.message}</AuthNotice>
        </div>
      ) : null}

      {!isSignUp ? (
        <Button
          className="mt-5 h-11 w-full"
          disabled={busy}
          onClick={handlePasskey}
          type="button"
          variant="outline"
        >
          {pending === "passkey" ? (
            <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <Fingerprint aria-hidden className="size-4" />
          )}
          Use a passkey
        </Button>
      ) : null}
      {providers.length > 0 ? (
        <>
          <div className={cn("flex flex-col gap-2", isSignUp ? "mt-5" : "mt-2")}>
            {providers.map((provider) => {
              const Icon = providerIcons[provider];
              return (
                <Button
                  className="h-11 w-full"
                  disabled={busy}
                  key={provider}
                  onClick={() => handleSocial(provider)}
                  type="button"
                  variant="outline"
                >
                  {pending === provider ? (
                    <Loader2
                      aria-hidden
                      className="size-4 animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <Icon />
                  )}
                  Continue with {providerNames[provider]}
                </Button>
              );
            })}
          </div>
          <AuthDivider>or with email</AuthDivider>
        </>
      ) : isSignUp ? (
        <div className="mt-5" />
      ) : (
        <AuthDivider>or with email</AuthDivider>
      )}

      <form className="flex flex-col gap-3.5" onSubmit={handleSubmit} data-ready={hydrated}>
        {isSignUp ? (
          <AuthField
            autoComplete="name"
            id="auth-name"
            label="Name"
            maxLength={DISPLAY_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        ) : null}
        <EmailField
          // "webauthn" lets the browser offer saved passkeys here (passkey autofill).
          autoComplete={isSignUp ? "email" : "username webauthn"}
          error={emailError}
          id="auth-email"
          label="Email"
          onChange={(event) => {
            setEmail(event.target.value);
            if (error?.field === "email") setError(null);
          }}
          ref={emailRef}
          placeholder="name@example.com"
          required
          value={email}
        />
        <PasswordField
          autoComplete={isSignUp ? "new-password" : "current-password"}
          id="auth-password"
          label="Password"
          maxLength={128}
          minLength={isSignUp ? 8 : undefined}
          onChange={(event) => setPassword(event.target.value)}
          required
          value={password}
        />
        {isSignUp && productUpdates ? (
          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-6 text-muted-foreground">
            <input
              checked={updates}
              className="mt-1.5 size-4 shrink-0 accent-primary"
              name="product-updates"
              onChange={(event) => setUpdates(event.target.checked)}
              type="checkbox"
            />
            <span>Send me occasional product updates</span>
          </label>
        ) : null}
        <Button
          aria-busy={turnstile.pending}
          className="mt-1 h-11 w-full"
          disabled={busy}
          type="submit"
        >
          {pending === "credentials" ? (
            <>
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              {isSignUp ? "Creating account…" : "Signing in…"}
            </>
          ) : isSignUp ? (
            "Create account"
          ) : (
            "Sign in"
          )}
        </Button>
      </form>
      {shownError ? (
        <AuthError className="mt-3">
          {shownError.signInInstead ? (
            <>
              An account with this email already exists.{" "}
              <Link className={cn(authLinkClass, "text-destructive underline")} href={switchHref}>
                Sign in instead
              </Link>
            </>
          ) : (
            shownError.message
          )}
        </AuthError>
      ) : null}
      {/* Below the button: a challenge Cloudflare shows (rarely) pushes nothing you aim at. */}
      <Turnstile className="mt-3" controller={turnstile} />
      {isSignUp ? (
        <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">
          By creating an account you agree to the{" "}
          <Link
            className={cn(authLinkClass, "font-normal text-foreground underline")}
            href="/terms"
          >
            Terms
          </Link>{" "}
          and the{" "}
          <Link
            className={cn(authLinkClass, "font-normal text-foreground underline")}
            href="/privacy"
          >
            Privacy Policy
          </Link>
          .
        </p>
      ) : (
        <p className="mt-1 flex justify-center">
          <Link
            className={cn(
              authLinkClass,
              "inline-flex min-h-11 items-center justify-center text-sm font-normal text-muted-foreground hover:text-foreground",
            )}
            href="/forgot-password"
          >
            Forgot your password?
          </Link>
        </p>
      )}

      {isSignUp || signUpLink ? (
        <p className={authFooterClass}>
          {isSignUp ? "Already have an account?" : "New to ReceiptOCR?"}{" "}
          <Link
            className={cn(
              authLinkClass,
              "inline-flex min-h-11 min-w-11 items-center justify-center",
            )}
            href={switchHref}
          >
            {isSignUp ? "Sign in" : "Create an account"}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
