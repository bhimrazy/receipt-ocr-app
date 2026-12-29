"use client";

import type { NewsletterList } from "@receipt-ocr/core";
import { Button } from "@receipt-ocr/ui/components/button";
import { Input } from "@receipt-ocr/ui/components/input";
import { Check } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Turnstile, useTurnstile } from "@/components/turnstile";

type Status = "idle" | "sending" | "sent" | "error";

const FAILED = "That didn't go through. Try again in a moment.";

const COPY: Record<NewsletterList, { button: string; note: string }> = {
  product_updates: {
    button: "Subscribe",
    note: "A few emails a year. No spam. Unsubscribe from any email.",
  },
  on_device: { button: "Notify me", note: "One email if we build it, and nothing else." },
};

/** A list's signup (double opt-in): the same answer for every address. */
export function NewsletterSignup({ list = "product_updates" }: { list?: NewsletterList }) {
  const copy = COPY[list];
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const turnstile = useTurnstile();

  // On the home page the form is far below the fold, and Turnstile downloads over a megabyte, so it
  // mounts only once the form is near or focused.
  const formRef = useRef<HTMLFormElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const form = formRef.current;
    if (near || !form) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
      { rootMargin: "800px 0px" },
    );
    observer.observe(form);
    return () => observer.disconnect();
  }, [near]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === "sending") return;
    if (turnstile.blocker) {
      setStatus("error");
      setError(turnstile.blocker);
      return;
    }
    setStatus("sending");
    setError(null);
    const company =
      (event.currentTarget.elements.namedItem("company") as HTMLInputElement | null)?.value ?? "";
    try {
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...turnstile.fetchOptions?.headers },
        body: JSON.stringify({ email, company, list }),
      });
      turnstile.reset();
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? FAILED);
      }
      setStatus("sent");
    } catch (err) {
      turnstile.reset();
      setStatus("error");
      setError(err instanceof Error ? err.message : FAILED);
    }
  };

  if (status === "sent") {
    return (
      <div
        className="flex items-start gap-3 rounded-xl bg-primary/8 p-4 text-sm leading-6 ring-1 ring-inset ring-primary/25"
        role="status"
      >
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          Check your inbox. If this address isn&apos;t on the list yet, we&apos;ve sent a link to
          confirm it. Nothing is added until you click it.
        </p>
      </div>
    );
  }

  return (
    <form
      className="w-full"
      noValidate
      onFocus={() => setNear(true)}
      onSubmit={submit}
      ref={formRef}
    >
      <label className="sr-only" htmlFor={`${ids}-email`}>
        Email address
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Input
          aria-describedby={error ? `${ids}-error` : undefined}
          aria-invalid={status === "error" && error ? true : undefined}
          autoComplete="email"
          className="sm:flex-1"
          id={`${ids}-email`}
          inputMode="email"
          name="email"
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
          type="email"
          value={email}
        />
        {/* Honeypot: off-screen and out of the tab order. */}
        <input
          aria-hidden
          autoComplete="off"
          className="pointer-events-none absolute -left-[9999px] h-0 w-0 opacity-0"
          name="company"
          tabIndex={-1}
          type="text"
        />
        <Button
          variant="outline"
          aria-busy={status === "sending" || turnstile.pending}
          className="h-10 max-md:h-11"
          disabled={status === "sending"}
          type="submit"
        >
          {status === "sending" ? "Sending…" : copy.button}
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{copy.note}</p>
      {near ? <Turnstile className="mt-3" controller={turnstile} /> : null}
      {error ? (
        <p className="mt-3 text-sm leading-6 text-destructive" id={`${ids}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
