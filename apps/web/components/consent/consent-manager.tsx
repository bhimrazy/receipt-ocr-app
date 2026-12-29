"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useState } from "react";
import { isAnalyticsPath, stripUrl } from "@/lib/consent/config";
import { cardCopy } from "@/lib/consent/copy";
import {
  grantGtag,
  gtagPageView,
  initGtag,
  setGtagDisabled,
  withdrawGtag,
} from "@/lib/consent/gtag";
import { allowedTools, needsAnswer, type ConsentFeatures } from "@/lib/consent/state";
import { currentConsent, setGaConfigured, useConsent } from "@/lib/consent/store";
import { ConsentCard } from "./consent-card";
import { ConsentDialog } from "./consent-dialog";
import { VisitorAnalytics } from "./visitor-analytics";

/**
 * Mounted once in the root layout. Asks for consent only when a tool that needs it is
 * configured, and runs analytics only on the public allowlist (lib/consent/config.ts).
 */
export function ConsentManager({
  gaMeasurementId,
  postHog,
  vercelAnalytics,
}: {
  gaMeasurementId: string | undefined;
  postHog: { key: string; host: string } | null;
  vercelAnalytics: boolean;
}) {
  const pathname = usePathname();
  const consent = useConsent();
  const features: ConsentFeatures = {
    googleAnalytics: Boolean(gaMeasurementId),
    postHog: Boolean(postHog),
    visitCounts: vercelAnalytics || Boolean(postHog),
  };
  useEffect(() => setGaConfigured(features.googleAnalytics), [features.googleAnalytics]);
  const publicPage = isAnalyticsPath(pathname);
  const allowed = consent.hydrated
    ? allowedTools(consent.record, consent.signals, features)
    : { analytics: false, visitCounts: false };

  // Set during render, before the router commits the new URL: gtag.js listens to history
  // changes and must already be off when a client navigation leaves the allowlist.
  if (gaMeasurementId && typeof window !== "undefined") {
    setGtagDisabled(gaMeasurementId, !(publicPage && allowed.analytics));
  }

  const asks =
    consent.hydrated && publicPage && needsAnswer(consent.record, consent.signals, features);
  const saved = consent.justSaved;

  return (
    <>
      {/* The card's own line takes focus after a choice in the card, so it isn't repeated here. */}
      <p aria-live="polite" className="sr-only">
        {asks ? cardCopy.announcement : saved?.from === "dialog" ? saved.message : ""}
      </p>
      {asks && <ConsentCard features={features} />}
      {!asks && saved && publicPage && <ConsentCard features={features} saved={saved} />}
      <ConsentDialog features={features} />
      {gaMeasurementId && (
        <GoogleAnalytics
          id={gaMeasurementId}
          on={allowed.analytics}
          pathname={publicPage ? pathname : null}
        />
      )}
      {postHog && consent.hydrated && (
        <VisitorAnalytics
          googleAnalytics={features.googleAnalytics}
          host={postHog.host}
          keepId={allowed.analytics && allowed.visitCounts}
          on={publicPage && allowed.visitCounts}
          projectKey={postHog.key}
        />
      )}
      {vercelAnalytics && publicPage && allowed.visitCounts && (
        <Analytics beforeSend={(event) => visitCountsBeforeSend(event, features)} />
      )}
    </>
  );
}

/**
 * Vercel's script stays on the page after a client navigation, so every event is checked here:
 * dropped outside the allowlist or once the visitor objects, and sent without its query string.
 */
function visitCountsBeforeSend(
  event: BeforeSendEvent,
  features: ConsentFeatures,
): BeforeSendEvent | null {
  const url = stripUrl(event.url);
  if (!url || !isAnalyticsPath(new URL(url).pathname)) return null;
  const { record, signals } = currentConsent();
  if (!allowedTools(record, signals, features).visitCounts) {
    return null;
  }
  return { ...event, url };
}

function GoogleAnalytics({
  id,
  on,
  pathname,
}: {
  id: string;
  on: boolean;
  /** Null outside the allowlist. */
  pathname: string | null;
}) {
  const [loaded, setLoaded] = useState(false);
  const active = on && pathname !== null;

  // Once loaded, gtag.js stays. The queue is set up during render because <Script> injects the
  // tag from its own effect, which runs before any effect here; initGtag runs once per page.
  if (active && !loaded) {
    initGtag(id);
    setLoaded(true);
  }

  useEffect(() => {
    if (!loaded) return;
    if (on) grantGtag();
    else withdrawGtag(id);
  }, [loaded, on, id]);

  useEffect(() => {
    if (loaded && on && pathname) gtagPageView(pathname);
  }, [loaded, on, pathname]);

  if (!loaded) return null;
  return (
    <Script
      id="gtag-js"
      src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`}
      strategy="afterInteractive"
    />
  );
}
