"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { Loader2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authErrorMessage } from "@/lib/auth-errors";
import { Turnstile, useTurnstile } from "@/components/turnstile";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { isStandaloneDisplay } from "@/lib/display-mode";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { AuthError, AuthMessage, authFooterClass, authLinkClass } from "./auth-field";
import { FocusHeading } from "./focus-heading";

const RESEND_COOLDOWN_SECONDS = 30;
const noopSubscribe = () => () => {};

/**
 * Shown when an email/password account must confirm its address: right after sign-up, and when
 * an unconfirmed account tries to sign in (Better Auth has already sent a fresh link by then).
 */
export function CheckEmail({
  email,
  reason,
  callbackURL,
  redirectTo,
  onBack,
}: {
  email: string;
  reason: "sign-up" | "sign-in";
  /** Where the confirmation link sends the user, already signed in. */
  callbackURL: string;
  /** Where to go if the link is opened in another tab of this browser. */
  redirectTo: string;
  onBack: () => void;
}) {
  const turnstile = useTurnstile();
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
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
              variant="outline"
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
            <Button className="h-11 w-full" onClick={onBack} variant="ghost">
              Use a different email
            </Button>
          </>
        }
        icon={MailCheck}
        title={reason === "sign-up" ? "Confirm your email" : "Confirm your email first"}
      >
        <p role="status">
          {reason === "sign-up" ? "We sent a link to " : "We sent a new link to "}
          <span className="break-all font-medium text-foreground">{email}</span>.
          {standalone
            ? " The link opens in your browser. Finish there, then come back here and sign in."
            : " Open it in this browser and you'll be signed in. On another device, you'll choose a password first."}
        </p>
        <p>The link works for 1 hour. If you can&apos;t find the email, check your spam folder.</p>
        {resent && !error ? (
          <p className="text-muted-foreground" role="status">
            If a new email doesn&apos;t arrive in a few minutes, use the last one we sent.
          </p>
        ) : null}
        <Turnstile controller={turnstile} />
        {error ? <AuthError>{error}</AuthError> : null}
      </AuthMessage>
      {reason === "sign-up" ? (
        <p className={authFooterClass}>
          Already have an account?{" "}
          <Link
            className={cn(
              authLinkClass,
              "inline-flex min-h-11 min-w-11 items-center justify-center",
            )}
            href={callbackURL}
          >
            Sign in
          </Link>
        </p>
      ) : null}
    </FocusHeading>
  );
}
