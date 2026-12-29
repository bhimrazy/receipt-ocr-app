"use client";

import { Badge } from "@receipt-ocr/ui/components/badge";
import { Button } from "@receipt-ocr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@receipt-ocr/ui/components/dialog";
import { Switch } from "@receipt-ocr/ui/components/switch";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import {
  ANALYTICS,
  COOKIE_SETTINGS,
  NECESSARY,
  VISIT_COUNTS,
  analyticsCookieName,
  dialogCopy,
  savedCopy,
} from "@/lib/consent/copy";
import {
  ACCEPT_ALL,
  REJECT_ALL,
  allowedTools,
  type ConsentChoice,
  type ConsentFeatures,
} from "@/lib/consent/state";
import {
  closeConsentSettings,
  consentReturnFocus,
  saveConsent,
  useConsent,
} from "@/lib/consent/store";

/** Opened by "Cookie settings" in the card, the footers and the account menu. */
export function ConsentDialog({ features }: { features: ConsentFeatures }) {
  const { dialogOpen, signals } = useConsent();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const blockedBy = signals.gpc ? "Global Privacy Control" : signals.dnt ? "Do Not Track" : null;
  return (
    <Dialog onOpenChange={(open) => !open && closeConsentSettings()} open={dialogOpen}>
      <DialogContent
        finalFocus={() => consentReturnFocus() ?? true}
        // The first control may be below the fold, and focusing it would open the dialog scrolled.
        initialFocus={() => titleRef.current ?? true}
        // The middle scrolls, so the title and every answer stay in view on a short screen.
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden max-md:overflow-hidden sm:max-w-lg"
      >
        {/* Remounted on each open so the switches start from the saved choice. */}
        {dialogOpen && (
          <ConsentForm blockedBy={blockedBy} titleRef={titleRef} features={features} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConsentForm({
  features,
  blockedBy,
  titleRef,
}: {
  features: ConsentFeatures;
  /** The browser's privacy signal, which nothing here can overrule. */
  blockedBy: string | null;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const { record, signals } = useConsent();
  const allowed = allowedTools(record, signals, features);
  const [choice, setChoice] = useState<ConsentChoice>({
    analytics: allowed.analytics,
    marketing: false,
    visitCounts: allowed.visitCounts,
  });
  const cookies = features.googleAnalytics || features.postHog;
  const optional = cookies || features.visitCounts;
  // The returning-visitor cookie only adds to the visits counted.
  const needsVisitCounts = features.postHog && !choice.visitCounts && !blockedBy;

  return (
    <>
      <DialogHeader className="shrink-0 pb-3">
        <DialogTitle className="outline-none" ref={titleRef} tabIndex={-1}>
          {COOKIE_SETTINGS}
        </DialogTitle>
      </DialogHeader>

      <div className="-mx-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pb-4">
        <DialogDescription>
          {!optional
            ? dialogCopy.introNothingOptional
            : blockedBy
              ? dialogCopy.blocked(blockedBy)
              : dialogCopy.intro}
        </DialogDescription>

        <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
          <section className="p-4">
            <Row
              description={dialogCopy.necessary}
              title={<h3 className="text-sm font-medium">{NECESSARY}</h3>}
            >
              <Badge variant="secondary">Always on</Badge>
            </Row>
          </section>

          {optional && (
            <section className="flex flex-col gap-4 p-4">
              <div>
                <h3 className="text-sm font-medium">{ANALYTICS}</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {dialogCopy.analytics}
                </p>
              </div>
              {features.visitCounts && (
                <SwitchRow
                  checked={choice.visitCounts}
                  description={dialogCopy.visitCounts(features, blockedBy)}
                  disabled={Boolean(blockedBy)}
                  name={VISIT_COUNTS}
                  onChange={(visitCounts) =>
                    setChoice((c) => ({
                      ...c,
                      visitCounts,
                      analytics: c.analytics && (visitCounts || !features.postHog),
                    }))
                  }
                />
              )}
              {cookies && (
                <SwitchRow
                  checked={choice.analytics}
                  description={dialogCopy.analyticsCookie(features, blockedBy)}
                  disabled={Boolean(blockedBy) || needsVisitCounts}
                  hint={needsVisitCounts ? dialogCopy.needsVisitCounts : undefined}
                  name={analyticsCookieName(features)}
                  onChange={(analytics) => setChoice((c) => ({ ...c, analytics }))}
                />
              )}
            </section>
          )}
          {/* A Marketing category goes here once a marketing tool exists; none does today. */}
        </div>

        <p className="text-sm text-muted-foreground">
          <Link
            className="rounded-sm text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href="/cookies"
            onClick={closeConsentSettings}
          >
            Read the cookie policy
          </Link>{" "}
          for every cookie and how long it lasts.
        </p>
      </div>

      <DialogFooter className="grid shrink-0 grid-cols-2">
        {optional && !blockedBy ? (
          <>
            <Button
              className="h-11"
              onClick={() => saveConsent(REJECT_ALL, savedCopy.rejectAll)}
              variant="secondary"
            >
              {dialogCopy.rejectAll}
            </Button>
            <Button
              className="h-11"
              onClick={() => saveConsent(ACCEPT_ALL, savedCopy.accept(features))}
              variant="secondary"
            >
              {dialogCopy.acceptAll}
            </Button>
            <Button
              className="col-span-2 h-11"
              onClick={() => saveConsent(choice, savedCopy.choices)}
              variant="secondary"
            >
              {dialogCopy.save}
            </Button>
          </>
        ) : (
          <Button className="col-span-2 h-11" onClick={closeConsentSettings} variant="secondary">
            {dialogCopy.close}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

function SwitchRow({
  name,
  description,
  hint,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  description: string;
  /** Why the switch can't be used right now. */
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <Row
      description={
        <span id={`${id}-description`}>
          {description}
          {hint && <span className="mt-1 block font-medium text-foreground">{hint}</span>}
        </span>
      }
      title={
        <h4 className="text-sm font-medium" id={`${id}-name`}>
          {name}
        </h4>
      }
    >
      <Switch
        aria-describedby={`${id}-description`}
        aria-labelledby={`${id}-name`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </Row>
  );
}

function Row({
  title,
  description,
  children,
}: {
  title: React.ReactNode;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        {title}
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="flex min-h-11 shrink-0 items-center md:min-h-0 md:pt-0.5">{children}</div>
    </div>
  );
}
