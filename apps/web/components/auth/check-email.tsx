"use client";

import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { Link2Off, Loader2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authErrorMessage } from "@/lib/auth-errors";
import { Turnstile, useTurnstile } from "@/components/turnstile";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { isStandaloneDisplay } from "@/lib/display-mode";
import { DEFAULT_REDIRECT } from "@/lib/redirect";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { AuthError, AuthMessage, authFooterClass, authLinkClass } from "./auth-field";
import { FocusHeading } from "./focus-heading";

const RESEND_COOLDOWN_SECONDS = 30;
const noopSubscribe = () => () => {};

/**
 * Why the screen shows: a new sign-up, a sign-in with an unconfirmed account (Better Auth has
 * already sent a fresh link by then), or a link that expired or can't be used, opened in the
 * browser that signed up. The last two have sent nothing yet.
 */
export type CheckEmailReason = "sign-up" | "sign-in" | "expired" | "broken";

const titles: Record<CheckEmailReason, string> = {
  "sign-up": "Confirm your email",
  "sign-in": "Confirm your email first",
  expired: "This link has expired",
  broken: "This link can't be used",
};

/** Shown while an email and password account must confirm its address. */
export function CheckEmail({
  email,
  reason,
  callbackURL,
  redirectTo,
  onBack,
}: {
  email: string;
  reason: CheckEmailReason;
  /** Where the confirmation link sends the user, already signed in. */
  callbackURL: string;
  /** Where to go if the link is opened in another tab of this browser. */
  redirectTo: string;
  /** Returns to the form this screen replaced; without one, "a different email" opens sign-up. */
  onBack?: () => void;
}) {
  const turnstile = useTurnstile();
  const badLink = reason === "expired" || reason === "broken";
  const [cooldown, setCooldown] = useState(badLink ? 0 : RESEND_COOLDOWN_SECONDS);
  const [sending, setSending] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The link opens in the browser, not in the installed app, which stays signed out.
  const standalone = useSyncExternalStore(noopSubscribe, isStandaloneDisplay, () => false);

  // A link opened in another tab signs this browser in; pick that up when the user comes back.
  useEffect(() => {
    async function onVisible() {
      if (document.visibilityState !== "visible") return;
      const { data } = await settle(authClient.getSession());
      if (data?.session) window.location.assign(redirectTo);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [redirectTo]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function resend() {
    setError(null);
    if (turnstile.blocker) {
      if (!turnstile.broken) setError(turnstile.blocker);
      return;
    }
    setSending(true);
    const { error: sendError } = await settle(
      authClient.sendVerificationEmail({
        email,
        callbackURL,
        fetchOptions: turnstile.fetchOptions,
      }),
    );
    turnstile.reset();
    setSending(false);
    if (sendError) {
      setError(authErrorMessage(sendError));
      return;
    }
    setResent(true);
    setCooldown(RESEND_COOLDOWN_SECONDS);
  }

  const signInQuery =
    redirectTo === DEFAULT_REDIRECT ? "" : `?redirect=${encodeURIComponent(redirectTo)}`;
  // Once a bad link's replacement is on its way, this is the ordinary "check your email".
  const asking = badLink && !resent;
  const address = <span className="font-medium wrap-anywhere text-foreground">{email}</span>;
  return (
    <FocusHeading>
      <AuthMessage
        actions={
          <>
            <Button
              className="h-11 w-full data-disabled:opacity-50"
              disabled={sending || cooldown > 0}
              focusableWhenDisabled
              aria-busy={turnstile.pending}
              onClick={resend}
              variant={asking ? "default" : "outline"}
            >
              {sending ? (
                <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              ) : null}
              {cooldown > 0 ? (
                <span>
                  Send a new email in <span className="font-mono tabular-nums">{cooldown}s</span>
                </span>
              ) : (
                "Send a new email"
              )}
            </Button>
            {onBack ? (
              <Button className="h-11 w-full" onClick={onBack} variant="ghost">
                Use a different email
              </Button>
            ) : (
              <Link
                className={cn(buttonVariants({ variant: "ghost" }), "h-11 w-full")}
                href={`/sign-up${signInQuery}`}
              >
                Use a different email
              </Link>
            )}
          </>
        }
        footer={
          reason === "sign-in" ? null : (
            <p className={authFooterClass}>
              {badLink ? "Already confirmed it?" : "Already have an account?"}{" "}
              <Link
                className={cn(
                  authLinkClass,
                  "inline-flex min-h-11 min-w-11 items-center justify-center",
                )}
                href={`/sign-in${signInQuery}`}
              >
                Sign in
              </Link>
            </p>
          )
        }
        icon={asking ? Link2Off : MailCheck}
        title={titles[badLink && resent ? "sign-up" : reason]}
        tone={asking ? "warning" : "primary"}
      >
        <p role="status">
          {asking ? (
            <>
              Send a new one to {address} and open it in this browser. You won&apos;t need your
              password.
            </>
          ) : (
            <>
              {reason === "sign-up" ? "We sent a link to " : "We sent a new link to "}
              {address}.
              {standalone
                ? " The link opens in your browser. Finish there, then come back here and sign in."
                : " Open it in this browser and you'll be signed in. On another device, you'll choose a password first."}
            </>
          )}
        </p>
        {asking ? null : (
          <p>
            The link works for 1 hour. If you can&apos;t find the email, check your spam folder.
          </p>
        )}
        {resent && !error && !badLink ? (
          <p className="text-muted-foreground" role="status">
            If a new email doesn&apos;t arrive in a few minutes, use the last one we sent.
          </p>
        ) : null}
        <Turnstile controller={turnstile} />
        {error ? <AuthError>{error}</AuthError> : null}
      </AuthMessage>
    </FocusHeading>
  );
}
