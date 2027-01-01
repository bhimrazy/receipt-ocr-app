"use client";

import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleCheck, Link2Off, Loader2, MailCheck, MailWarning, UserRoundX } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { changeEmailAction } from "@/app/change-email/actions";
import { settleAction } from "@/lib/api-request";
import { signOutAndClearHint } from "@/lib/auth-client";
import type { EmailChangeView } from "@/lib/change-email";
import { CHANGE_EMAIL_SIGN_IN, DEFAULT_REDIRECT } from "@/lib/redirect";
import { AuthError, authFooterClass, AuthMessage, authLinkClass } from "./auth-field";
import { FocusHeading } from "./focus-heading";

const EMAIL_SETTINGS = "/app/settings#email-heading";

const settingsLink = (
  <Link className={cn(buttonVariants(), "h-11 w-full")} href={EMAIL_SETTINGS}>
    Go to Settings
  </Link>
);

const Spinner = () => (
  <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
);

const COPY = {
  approve: {
    title: "Approve your email change?",
    body: "We'll then send a link to the new address to finish.",
    button: "Approve change",
    pending: "Approving…",
  },
  confirm: {
    title: "Finish changing your email?",
    body: "This is the last step. After it, use the new address when you sign in with email.",
    button: "Change email",
    pending: "Changing…",
  },
} as const;

/**
 * Every state of /change-email. `initial` is read once: the action clears the link's cookie, which
 * renders the page again behind this card while it is still leaving for Settings.
 */
export function ChangeEmail({ initial, refusal }: { initial: EmailChangeView; refusal?: string }) {
  const [view, setView] = useState(initial);
  // Keyed, so focus moves to the new heading when a press swaps the card.
  const key = view.state === "ready" ? `${view.step}:${view.newEmail}` : view.state;
  return (
    <FocusHeading key={key}>
      <Card onChange={setView} refusal={refusal} view={view} />
    </FocusHeading>
  );
}

function Card({
  view,
  refusal,
  onChange,
}: {
  view: EmailChangeView;
  refusal?: string;
  onChange: (view: EmailChangeView) => void;
}) {
  switch (view.state) {
    case "ready":
      return <Confirm link={view} onChange={onChange} refusal={refusal} />;
    case "other-account":
      return <OtherAccount signedInAs={view.signedInAs} />;
    case "taken":
      return (
        <AuthMessage
          actions={settingsLink}
          icon={MailWarning}
          title="This address is already in use"
          tone="warning"
        >
          <p>
            <Address>{view.newEmail}</Address> already has a ReceiptOCR account. Choose a different
            address in Settings.
          </p>
        </AuthMessage>
      );
    case "done":
      return (
        <AuthMessage
          actions={
            view.signedIn ? (
              settingsLink
            ) : (
              <Link className={cn(buttonVariants(), "h-11 w-full")} href="/sign-in">
                Sign in
              </Link>
            )
          }
          icon={CircleCheck}
          title="Your email is already changed"
        >
          <p>Use your new address when you sign in with email.</p>
        </AuthMessage>
      );
    default:
      return (
        <AuthMessage
          actions={settingsLink}
          icon={Link2Off}
          title={view.state === "expired" ? "This link has expired" : "This link can't be used"}
          tone="warning"
        >
          <p>
            {view.state === "expired"
              ? "Links work for 1 hour."
              : "It may be incomplete or no longer needed."}{" "}
            If your email hasn&apos;t changed, start again in Settings.
          </p>
        </AuthMessage>
      );
  }
}

const Address = ({ children }: { children: string }) => (
  <span className="font-medium wrap-anywhere text-foreground">{children}</span>
);

function Confirm({
  link,
  refusal,
  onChange,
}: {
  link: Extract<EmailChangeView, { state: "ready" }>;
  refusal?: string;
  onChange: (view: EmailChangeView) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(refusal ?? null);
  const pressed = useRef(false);
  const copy = COPY[link.step];

  async function press() {
    // The button stays focusable while pending, so it can be pressed again.
    if (pressed.current) return;
    pressed.current = true;
    setPending(true);
    setError(null);
    const result = await settleAction(
      changeEmailAction({ step: link.step, newEmail: link.newEmail }),
    );
    // Full loads, so the new address or the ended session is read everywhere.
    if (result.ok) return window.location.assign(result.redirectTo);
    if ("signIn" in result) return window.location.assign(result.signIn);
    pressed.current = false;
    setPending(false);
    if ("link" in result) onChange(result.link);
    else setError(result.error);
  }

  return (
    <AuthMessage
      actions={
        <>
          {refusal ? null : (
            <Button
              className="h-11 w-full data-disabled:opacity-50"
              disabled={pending}
              focusableWhenDisabled
              onClick={press}
            >
              {pending ? (
                <>
                  <Spinner />
                  {copy.pending}
                </>
              ) : (
                copy.button
              )}
            </Button>
          )}
          <Link
            className={cn(buttonVariants({ variant: "ghost" }), "h-11 w-full")}
            href="/app/settings"
          >
            Not now
          </Link>
        </>
      }
      footer={
        refusal ? null : (
          <div className={authFooterClass}>
            <p className="pt-2">Didn&apos;t ask for this? Choose Not now.</p>
            <Link
              className={cn(authLinkClass, "inline-flex min-h-11 items-center justify-center")}
              href="/app/settings#password-heading"
            >
              Change your password
            </Link>
          </div>
        )
      }
      icon={MailCheck}
      title={copy.title}
    >
      {refusal ? null : <p>{copy.body}</p>}
      <dl className="divide-y divide-border rounded-xl bg-background/50 ring-1 ring-inset ring-border">
        {[
          { label: "Current email", value: link.email },
          { label: "New email", value: link.newEmail },
        ].map(({ label, value }) => (
          <div
            className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-baseline sm:gap-4"
            key={label}
          >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-mono text-sm wrap-anywhere text-foreground sm:text-right">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {error ? <AuthError>{error}</AuthError> : null}
    </AuthMessage>
  );
}

function OtherAccount({ signedInAs }: { signedInAs: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function switchAccount() {
    if (pending) return;
    setPending(true);
    setError(null);
    const { error: signOutError } = await signOutAndClearHint();
    // The link stays in this browser, so the right account comes back to it.
    if (!signOutError) return window.location.assign(CHANGE_EMAIL_SIGN_IN);
    setPending(false);
    setError(signOutError);
  }

  return (
    <AuthMessage
      actions={
        <>
          <Button
            className="h-11 w-full data-disabled:opacity-50"
            disabled={pending}
            focusableWhenDisabled
            onClick={switchAccount}
          >
            {pending ? <Spinner /> : null}
            Sign out and switch account
          </Button>
          <Link
            className={cn(buttonVariants({ variant: "ghost" }), "h-11 w-full")}
            href={DEFAULT_REDIRECT}
          >
            Go to the app
          </Link>
        </>
      }
      icon={UserRoundX}
      title="This link is for a different account"
      tone="warning"
    >
      <p>
        You are signed in as <Address>{signedInAs}</Address>. To continue, switch to the account
        that is changing its email. Didn&apos;t ask for this? Ignore it and nothing changes.
      </p>
      {error ? <AuthError>{error}</AuthError> : null}
    </AuthMessage>
  );
}
