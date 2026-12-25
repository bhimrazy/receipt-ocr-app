import { NEWSLETTER_LISTS, newsletterTokenList, type NewsletterList } from "@receipt-ocr/core";
import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleAlert, CircleCheck, MailCheck } from "lucide-react";
import Link from "next/link";
import { ContactButton } from "@/components/contact-button";
import { SlimHeader } from "@/components/legal-page";
import { SiteFooter } from "@/components/site-footer";
import { SupportWidget } from "@/components/support-widget";
import { AuthMessage } from "@/components/auth/auth-field";

const PRODUCT_UPDATES = {
  confirm: {
    title: "Confirm product updates",
    body: "One click and you're on the list. We'll send a short note a few times a year, never spam.",
    button: "Confirm subscription",
    done: "You're on the list",
    doneBody:
      "Thanks for subscribing. Expect a short note a few times a year, and you can unsubscribe from any email.",
  },
  unsubscribe: {
    title: "Unsubscribe from product updates",
    body: "Press the button and we'll stop sending product updates to this address.",
    button: "Unsubscribe",
    done: "You're unsubscribed",
    doneBody:
      "We won't send you product updates, even if this address is entered in the form again. Your account, if you have one, is not affected.",
  },
};

const COPY: Record<NewsletterList, typeof PRODUCT_UPDATES & { from: string }> = {
  product_updates: { ...PRODUCT_UPDATES, from: "the home page" },
  on_device: {
    from: "the pricing page",
    confirm: {
      title: "Email me if you build it",
      body: "Press the button and we'll email you once if we build a mode that reads receipts on your phone. Nothing else.",
      button: "Confirm",
      done: "You're on the list",
      doneBody:
        "We'll email you once if we build it. That email has an unsubscribe link, and nothing else is sent.",
    },
    unsubscribe: {
      title: "Stop the email about reading on your phone",
      body: "Press the button and we won't email you if we build it.",
      button: "Unsubscribe",
      done: "You're unsubscribed",
      doneBody:
        "We won't email you about it, even if this address is entered in the form again. Product updates and your account, if you have them, are not affected.",
    },
  },
};

const problems = (from: string): Record<string, { title: string; body: string }> => ({
  invalid: {
    title: "This link doesn't work",
    body: `It may be incomplete or have been changed. Use the link from the email again, or sign up again from ${from}.`,
  },
  expired: {
    title: "This link has expired",
    body: `Confirmation links last 48 hours. Sign up again from ${from} and we'll send a new one.`,
  },
  opted_out: {
    title: "This address is unsubscribed",
    body: "It was unsubscribed after this link was sent, so the link no longer adds it.",
  },
  unavailable: {
    title: "We couldn't do that right now",
    body: "Please try again in a few minutes by opening the link in your email again.",
  },
});

/** The list for the page copy: the action's `l` after a press, else the one the token names. */
const pageList = (list: string | undefined, token: string | undefined): NewsletterList =>
  NEWSLETTER_LISTS.find((known) => known === list) ??
  (token ? newsletterTokenList(token) : "product_updates");

/** One step of the emailed flow. Nothing happens on page load; only the button acts. */
export function NewsletterStep({
  step,
  token,
  result,
  list,
  action,
}: {
  step: "confirm" | "unsubscribe";
  token: string | undefined;
  result: string | undefined;
  list: string | undefined;
  action: (formData: FormData) => Promise<void>;
}) {
  const listCopy = COPY[pageList(list, token)];
  const copy = listCopy[step];
  const PROBLEMS = problems(listCopy.from);
  const problem = result ? PROBLEMS[result] : token ? undefined : PROBLEMS.invalid;
  const optedOut = result === "opted_out" || (result === "done" && step === "unsubscribe");
  return (
    <>
      <SlimHeader backFallback="/app" />
      <main className="bg-background px-5 py-14 text-foreground md:py-16">
        <div className="mx-auto max-w-md">
          {result === "done" ? (
            <AuthMessage icon={CircleCheck} title={copy.done} actions={<HomeLink />}>
              <p>{copy.doneBody}</p>
              {optedOut ? <JoinAgain /> : null}
            </AuthMessage>
          ) : problem ? (
            <AuthMessage
              icon={CircleAlert}
              tone="warning"
              title={problem.title}
              actions={<HomeLink />}
            >
              <p>{problem.body}</p>
              {optedOut ? <JoinAgain /> : null}
            </AuthMessage>
          ) : (
            <AuthMessage icon={MailCheck} title={copy.title}>
              <p>{copy.body}</p>
              <form action={action} className="mt-3">
                <input name="t" type="hidden" value={token} />
                <Button className="h-11 w-full" type="submit">
                  {copy.button}
                </Button>
              </form>
            </AuthMessage>
          )}
        </div>
      </main>
      <SiteFooter narrow />
      {optedOut ? <SupportWidget /> : null}
    </>
  );
}

/** The form stays silent for an opted-out address, so this is how its owner gets back on. */
function JoinAgain() {
  return (
    <p>
      Want these emails again later?{" "}
      <ContactButton
        className="h-auto p-0 align-baseline max-md:h-auto max-md:px-0"
        topic="getting-started"
        variant="link"
      >
        Contact us
      </ContactButton>{" "}
      from this address and we&apos;ll turn them back on.
    </p>
  );
}

function HomeLink() {
  return (
    <Link className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full")} href="/">
      Go to the home page
    </Link>
  );
}
