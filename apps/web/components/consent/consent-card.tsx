"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { Card } from "@receipt-ocr/ui/components/card";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useHoldBottom } from "@/lib/bottom-slot";
import { COOKIE_POLICY, COOKIE_SETTINGS, SAVED, cardCopy } from "@/lib/consent/copy";
import { ACCEPT_ALL, REJECT_ALL } from "@/lib/consent/state";
import {
  CONFIRMATION_ID,
  dismissConfirmation,
  openConsentSettingsFrom,
  saveConsent,
  type SavedChoice,
} from "@/lib/consent/store";

const CONFIRMATION_MS = 5000;

/**
 * A question, not a wall: the page stays usable around it, and it never takes focus by itself.
 * Accept and Decline share one style and size, so declining is as easy. After a choice it is one
 * line that goes away by itself.
 */
export function ConsentCard({ saved }: { saved?: SavedChoice }) {
  const shellRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  useHoldBottom("consent-card", true, shellRef);
  useEffect(() => {
    if (!saved) return;
    if (saved.takesFocus) messageRef.current?.focus();
    const timer = setTimeout(dismissConfirmation, CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  return (
    // The margins are padding here, so they count in the height that lifts the support launcher
    // and lets the page scroll clear.
    <div
      className="pointer-events-none fixed bottom-0 left-0 z-40 w-full pt-2 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:w-auto md:pb-5 md:pl-5"
      ref={shellRef}
    >
      {/* On short pages this text would be the largest paint. Chrome doesn't count text that is first
          painted transparent, and will-change keeps the fade from painting it again. */}
      <Card
        aria-label={cardCopy.label}
        // Otherwise the click on Decline would itself be counted.
        data-ph-no-autocapture
        className="pointer-events-auto rounded-xl bg-popover p-4 text-popover-foreground shadow-2xl shadow-black/50 light:shadow-float animate-in fade-in-0 motion-safe:slide-in-from-bottom-1 duration-200 will-change-[opacity,transform] sm:w-96"
        role="region"
      >
        {saved ? (
          <p
            className="text-sm leading-6 text-pretty outline-none"
            id={CONFIRMATION_ID}
            ref={messageRef}
            tabIndex={-1}
          >
            {saved.message}
          </p>
        ) : (
          <>
            <p className="text-sm leading-6 text-pretty">
              {cardCopy.text}{" "}
              <Link
                className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                href="/cookies"
              >
                {COOKIE_POLICY}
              </Link>
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Button
                className="h-11 flex-1 px-2"
                onClick={() => saveConsent(ACCEPT_ALL, SAVED)}
                variant="secondary"
              >
                {cardCopy.accept}
              </Button>
              <Button
                className="h-11 flex-1 px-2"
                onClick={() => saveConsent(REJECT_ALL, SAVED)}
                variant="secondary"
              >
                {cardCopy.decline}
              </Button>
              <Button
                aria-label={COOKIE_SETTINGS}
                className="h-11 px-3"
                onClick={(event) => openConsentSettingsFrom(event.currentTarget, { inCard: true })}
                variant="ghost"
              >
                {cardCopy.settings}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
