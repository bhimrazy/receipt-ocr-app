"use client";

import type {
  InterestAnswer,
  InterestAnswerCode,
  InterestReasonCode,
  InterestSurface,
} from "@receipt-ocr/core/interest";
import { Button } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Check, Loader2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { NewsletterSignup } from "@/components/newsletter-signup";

// A copy change needs a new code (`on_device_v2`): answers to different wording aren't comparable.
const QUESTION: InterestAnswer["question"] = "on_device_v1";

const ANSWERS: { code: InterestAnswerCode; label: string; asksReason: boolean }[] = [
  {
    code: "required",
    label: "I'd only use a receipt app that works this way",
    asksReason: true,
  },
  {
    code: "pay_or_switch",
    label: "I'd pay more for it, or switch to an app that has it",
    asksReason: true,
  },
  { code: "nice", label: "Nice to have, but I wouldn't pay more for it", asksReason: false },
  { code: "not_important", label: "It doesn't matter to me", asksReason: false },
];

const REASONS: { code: InterestReasonCode; label: string }[] = [
  { code: "offline", label: "I often have weak or no internet when I capture receipts" },
  { code: "device_only", label: "I don't want the photo to leave my phone at all" },
  { code: "no_ai_provider", label: "I don't want an AI company to see my receipts" },
  { code: "rules", label: "Rules I have to follow (clients, employer or the law)" },
];

const THANKS = "Thanks. We haven't built this, and your answer helps us decide.";
const FAILED = "That didn't go through. Try again in a moment.";
const LIMITED = "Too many answers from this network. Try again in 10 minutes.";

const option =
  "flex min-h-11 w-full items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5 text-left text-sm leading-6 text-foreground transition-colors outline-none hover:border-primary/50 hover:bg-wash focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-disabled:cursor-wait aria-disabled:opacity-60 aria-[current=true]:border-primary aria-[current=true]:bg-primary/10";

const subscribeNoop = () => () => {};

/**
 * An anonymous product question. One answer is one POST of our own codes, sent once; opening it
 * or skipping it sends nothing, and nothing is kept in the browser. Without JavaScript the form
 * still posts (answer only) and the route sends the visitor back to a `:target` note.
 */
export function InterestQuestion({
  surface,
  notify,
}: {
  surface: InterestSurface;
  /** Offer "Email me if you build it": the on-device newsletter list is on. */
  notify: boolean;
}) {
  const [picked, setPicked] = useState<InterestAnswerCode | null>(null);
  const [step, setStep] = useState<"ask" | "done" | "skipped">("ask");
  // The pressed button's value while its answer is on the way ("" for "Send without a reason").
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wantsEmail, setWantsEmail] = useState(false);
  const hydrated = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  const ids = useId();
  const reasonRef = useRef<HTMLFieldSetElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const reasonOpen = picked !== null;
  const sending = pending !== null;

  useEffect(() => {
    if (step !== "ask") resultRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (reasonOpen) reasonRef.current?.focus();
  }, [reasonOpen]);

  const send = async (answer: InterestAnswerCode, reason?: InterestReasonCode) => {
    setPending(reason ?? (picked ? "" : answer));
    setError(null);
    try {
      const body: InterestAnswer = { question: QUESTION, answer, reason, surface };
      const res = await fetch("/api/interest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(res.status === 429 ? (data?.error ?? LIMITED) : FAILED);
      }
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : FAILED);
    } finally {
      setPending(null);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (!button || sending) return;
    if (button.name === "answer") {
      const answer = ANSWERS.find((a) => a.code === button.value);
      if (!answer) return;
      if (answer.asksReason) setPicked(answer.code);
      else void send(answer.code);
    } else if (button.name === "reason" && picked) {
      const reason = REASONS.find((r) => r.code === button.value);
      void send(picked, reason?.code);
    }
  };

  return (
    <section
      aria-labelledby={`${ids}-title`}
      // The privacy policy says the answer goes to our own logs only, so no click here is counted.
      data-ph-no-autocapture
      className={cn("border-t border-border px-5", step === "skipped" ? "py-8" : "py-16 md:py-20")}
    >
      <div className="mx-auto max-w-2xl">
        <h2
          className="font-mono text-xs uppercase tracking-[0.22em] text-primary"
          id={`${ids}-title`}
        >
          One question
        </h2>

        {step === "done" ? (
          <div className="mt-4">
            <Thanks ref={resultRef} />
            {notify ? (
              <div className="mt-6">
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                  <input
                    checked={wantsEmail}
                    className="size-4 shrink-0 accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    onChange={(e) => setWantsEmail(e.target.checked)}
                    type="checkbox"
                  />
                  Email me if you build it
                </label>
                {wantsEmail ? (
                  <div className="mt-3">
                    <NewsletterSignup list="on_device" />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : step === "skipped" ? (
          <p
            className="mt-4 rounded-md text-sm text-muted-foreground outline-none"
            ref={resultRef}
            tabIndex={-1}
          >
            Skipped. Nothing was sent.
          </p>
        ) : (
          <>
            {/* Shown after a form post without JavaScript, when the route redirects here. */}
            <Thanks
              className="peer/thanks mt-4 hidden scroll-mt-28 target:flex"
              id="interest-thanks"
            />
            <p
              className="mt-4 hidden scroll-mt-28 text-sm leading-6 text-destructive target:block"
              id="interest-failed"
            >
              {FAILED}
            </p>
            <p
              className="mt-4 hidden scroll-mt-28 text-sm leading-6 text-destructive target:block"
              id="interest-limited"
            >
              {LIMITED}
            </p>
            <form
              action="/api/interest"
              aria-busy={sending}
              className="mt-4 peer-target/thanks:hidden"
              method="post"
              onSubmit={submit}
            >
              <input name="question" type="hidden" value={QUESTION} />
              <input name="surface" type="hidden" value={surface} />
              {/* Honeypot: off-screen and out of the tab order. */}
              <input
                aria-hidden
                autoComplete="off"
                className="pointer-events-none absolute -left-[9999px] h-0 w-0 opacity-0"
                name="company"
                tabIndex={-1}
                type="text"
              />
              <fieldset>
                <legend className="text-pretty text-base font-medium leading-7 text-foreground md:text-lg md:leading-8">
                  We&apos;re thinking about a mode that reads receipts on your phone, so the photo
                  is never sent to us or to an AI service. It would read fewer fields than today and
                  be slower on older phones. How much would it matter to you?
                </legend>
                <div className="mt-5 grid gap-2">
                  {ANSWERS.map((answer) => (
                    <button
                      aria-busy={pending === answer.code || undefined}
                      aria-controls={answer.asksReason && reasonOpen ? `${ids}-reason` : undefined}
                      aria-current={picked === answer.code || undefined}
                      aria-disabled={(sending && pending !== answer.code) || undefined}
                      className={option}
                      key={answer.code}
                      name="answer"
                      type="submit"
                      value={answer.code}
                    >
                      {picked === answer.code ? (
                        <Check aria-hidden className="size-4 shrink-0 text-primary" />
                      ) : null}
                      <span className="flex-1">{answer.label}</span>
                      {pending === answer.code ? <Spinner /> : null}
                    </button>
                  ))}
                </div>
              </fieldset>

              {reasonOpen ? (
                <fieldset
                  className="mt-6 scroll-mt-28 rounded-xl border border-border p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
                  id={`${ids}-reason`}
                  ref={reasonRef}
                  tabIndex={-1}
                >
                  <legend className="px-1 text-sm font-semibold">
                    What&apos;s the main reason?{" "}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </legend>
                  <div className="mt-1 grid gap-2">
                    {REASONS.map((reason) => (
                      <button
                        aria-busy={pending === reason.code || undefined}
                        aria-disabled={(sending && pending !== reason.code) || undefined}
                        className={option}
                        key={reason.code}
                        name="reason"
                        type="submit"
                        value={reason.code}
                      >
                        <span className="flex-1">{reason.label}</span>
                        {pending === reason.code ? <Spinner /> : null}
                      </button>
                    ))}
                  </div>
                  <Button
                    aria-busy={pending === "" || undefined}
                    aria-disabled={(sending && pending !== "") || undefined}
                    className="mt-3 aria-disabled:opacity-60"
                    name="reason"
                    type="submit"
                    value=""
                    variant="outline"
                  >
                    {pending === "" ? "Sending…" : "Send without a reason"}
                  </Button>
                </fieldset>
              ) : null}

              <p className="sr-only" role="status">
                {sending ? "Sending your answer…" : ""}
              </p>
              {error ? (
                <p className="mt-4 text-sm leading-6 text-destructive" role="alert">
                  {error}
                </p>
              ) : null}

              {hydrated ? (
                <Button
                  className="mt-3 -ml-4"
                  disabled={sending}
                  onClick={() => setStep("skipped")}
                  type="button"
                  variant="ghost"
                >
                  Skip
                </Button>
              ) : null}
            </form>
          </>
        )}
      </div>
    </section>
  );
}

function Thanks({
  ref,
  className,
  id,
}: {
  ref?: React.Ref<HTMLParagraphElement>;
  className?: string;
  id?: string;
}) {
  return (
    <p
      className={cn(
        "flex items-start gap-3 rounded-xl bg-primary/8 p-4 text-sm leading-6 ring-1 ring-inset ring-primary/25 outline-none",
        className,
      )}
      id={id}
      ref={ref}
      tabIndex={ref ? -1 : undefined}
    >
      <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      {THANKS}
    </p>
  );
}

function Spinner() {
  return (
    <Loader2
      aria-hidden
      className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
    />
  );
}
