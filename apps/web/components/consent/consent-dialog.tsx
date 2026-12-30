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
  COOKIE_POLICY,
  COOKIE_SETTINGS,
  NECESSARY,
  SAVED,
  dialogCopy,
} from "@/lib/consent/copy";
import { allowedTools, type ConsentFeatures } from "@/lib/consent/state";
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
        {/* Remounted on each open so the switch starts from the saved choice. */}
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
  const id = useId();
  const allowed = allowedTools(record, signals, features);
  const cookies = features.googleAnalytics || features.postHog;
  const optional = cookies || features.visitCounts;
  const [analytics, setAnalytics] = useState(cookies ? allowed.analytics : allowed.visitCounts);
  // The switch starts off, but visits are already counted without cookies.
  const countingNow = cookies && allowed.visitCounts && !allowed.analytics;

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
            <section className="p-4">
              <Row
                description={
                  <span id={`${id}-description`}>
                    {dialogCopy.analytics(features)}
                    {countingNow && ` ${dialogCopy.countingNow}`}
                  </span>
                }
                title={
                  <h3 className="text-sm font-medium" id={`${id}-name`}>
                    {ANALYTICS}
                  </h3>
                }
              >
                <Switch
                  aria-describedby={`${id}-description`}
                  aria-labelledby={`${id}-name`}
                  checked={analytics}
                  disabled={Boolean(blockedBy)}
                  onCheckedChange={setAnalytics}
                />
              </Row>
            </section>
          )}
          {/* A Marketing category goes here once a marketing tool exists; none does today. */}
        </div>
      </div>

      <DialogFooter className="shrink-0 flex-row items-center justify-between sm:justify-between">
        <Link
          className="inline-flex min-h-11 items-center rounded-sm text-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href="/cookies"
          onClick={closeConsentSettings}
        >
          {COOKIE_POLICY}
        </Link>
        {optional && !blockedBy ? (
          <Button
            className="h-11 px-6"
            onClick={() =>
              saveConsent(
                { analytics: analytics && cookies, marketing: false, visitCounts: analytics },
                SAVED,
              )
            }
          >
            {dialogCopy.save}
          </Button>
        ) : (
          <Button className="h-11 px-6" onClick={closeConsentSettings} variant="secondary">
            {dialogCopy.close}
          </Button>
        )}
      </DialogFooter>
    </>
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
