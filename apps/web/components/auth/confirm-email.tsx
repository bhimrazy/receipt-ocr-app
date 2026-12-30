"use client";

import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleCheck, Link2Off, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { choosePasswordAction } from "@/app/confirm-email/actions";
import { settleAction } from "@/lib/api-request";
import { DEFAULT_REDIRECT } from "@/lib/redirect";
import { AuthError, AuthHeading, AuthMessage, EmailField, authCardClass } from "./auth-field";
import { FocusHeading } from "./focus-heading";
import { PasswordField } from "./password-field";

export type LinkProblem = "expired" | "used" | "broken";

const TOO_SHORT = "Use at least 8 characters for your password.";

/** Screen 5: a confirmation link that can't hand over an account any more. */
export function ConfirmLinkProblem({
  problem,
  redirectTo = DEFAULT_REDIRECT,
}: {
  problem: LinkProblem;
  /** The page the link was for, e.g. an invitation; kept through sign-in. */
  redirectTo?: string;
}) {
  const query =
    redirectTo === DEFAULT_REDIRECT ? "" : `?redirect=${encodeURIComponent(redirectTo)}`;
  const signIn = (
    <Link className={cn(buttonVariants(), "h-11 w-full")} href={`/sign-in${query}`}>
      Sign in
    </Link>
  );
  if (problem === "used") {
    return (
      <AuthMessage
        actions={
          <>
            {signIn}
            <Link
              className={cn(buttonVariants({ variant: "ghost" }), "h-11 w-full")}
              href="/forgot-password"
            >
              Forgot your password?
            </Link>
          </>
        }
        icon={CircleCheck}
        title="This email is already confirmed"
      >
        <p>Sign in to continue.</p>
      </AuthMessage>
    );
  }
  return (
    <AuthMessage
      actions={
        <>
          {signIn}
          <Link
            className={cn(buttonVariants({ variant: "ghost" }), "h-11 w-full")}
            href={`/sign-up${query}`}
          >
            Create your account again
          </Link>
        </>
      }
      icon={Link2Off}
      title={problem === "expired" ? "This link has expired" : "This link can't be used"}
      tone="warning"
    >
      <p>
        {problem === "expired"
          ? "Links work for 1 hour. Sign in with the email and password you chose, and we'll email you a new one."
          : "It may be incomplete or no longer needed. Try signing in."}
      </p>
    </AuthMessage>
  );
}

/**
 * Screen 4: the link was opened in a browser without this sign-up, so the password typed at
 * sign-up can't be used here. Nothing is saved until the form is sent.
 */
export function ChoosePassword({
  token,
  email,
  callbackURL,
  redirectTo,
}: {
  token: string;
  email: string;
  callbackURL?: string;
  redirectTo?: string;
}) {
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const field = useRef<HTMLInputElement>(null);

  if (problem) {
    return (
      <FocusHeading>
        <ConfirmLinkProblem problem={problem} redirectTo={redirectTo} />
      </FocusHeading>
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The button stays focusable while saving, so Enter could submit again.
    if (pending || opening) return;
    if (password.length < 8) {
      setError(TOO_SHORT);
      field.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    const result = await settleAction(choosePasswordAction({ token, password, callbackURL }));
    if (!result.ok) {
      setPending(false);
      if ("link" in result) setProblem(result.link);
      else setError(result.error);
      return;
    }
    setOpening(true);
    // A full load, so the new session cookie is read everywhere.
    window.location.assign(result.redirectTo);
  }

  const errorId = "choose-password-error";
  return (
    <div className={authCardClass}>
      <AuthHeading title="Choose a password">
        We can&apos;t find your sign-up in this browser, so we can&apos;t use the password you
        typed. Choose one here. It replaces any earlier password.
      </AuthHeading>
      <form className="mt-5 flex flex-col gap-3.5" noValidate onSubmit={handleSubmit}>
        <EmailField
          autoComplete="username"
          className="bg-secondary text-ellipsis"
          id="choose-password-email"
          label="Email"
          name="username"
          readOnly
          value={email}
        />
        <PasswordField
          aria-describedby={error ? `choose-password-hint ${errorId}` : "choose-password-hint"}
          aria-invalid={error === TOO_SHORT || undefined}
          autoComplete="new-password"
          id="choose-password"
          label="Password"
          maxLength={128}
          minLength={8}
          name="password"
          onChange={(event) => {
            setPassword(event.target.value);
            setError(null);
          }}
          ref={field}
          value={password}
        />
        <Button
          className="mt-1 h-11 w-full data-disabled:opacity-50"
          disabled={pending || opening}
          focusableWhenDisabled
          type="submit"
        >
          {pending || opening ? (
            <>
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              {opening ? "Opening your account…" : "Saving…"}
            </>
          ) : (
            "Save and continue"
          )}
        </Button>
      </form>
      {error ? (
        <AuthError className="mt-3" id={errorId}>
          {error}
        </AuthError>
      ) : null}
      <div className="mt-5 flex flex-col gap-2 text-sm leading-6 text-muted-foreground">
        <p>Prefer to keep your password? Open the link in the browser where you signed up.</p>
        <p>Didn&apos;t sign up? Close this page. Nothing changes until you save.</p>
      </div>
    </div>
  );
}
