"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { whenIdle } from "@/lib/capture/idle";
import { allowedTools, consentDaysLeft } from "@/lib/consent/state";
import { currentConsent } from "@/lib/consent/store";
import { deleteVisitorId } from "@/lib/consent/visitor-id";

/** Set once the library is on the page, where it stays across client navigations. */
let library: typeof import("@/lib/consent/visitor-analytics") | null = null;

/** Loads PostHog once a public page has finished loading and the browser is idle. */
export function VisitorAnalytics({
  projectKey,
  host,
  googleAnalytics,
  on,
  keepId,
}: {
  projectKey: string;
  host: string;
  googleAnalytics: boolean;
  /** On a public page, and the visitor hasn't objected. */
  on: boolean;
  /** Analytics cookies are allowed, so the ID outlives the page. */
  keepId: boolean;
}) {
  useEffect(() => {
    library?.setVisitorCookie(keepId ? daysLeft() : null);
    // Also clears an ID that a decline elsewhere or a new privacy signal overrules.
    if (!keepId) deleteVisitorId(projectKey);
  }, [keepId, projectKey]);

  // The library stays loaded from the sign-up page into the app and back out after signing out.
  const pathname = usePathname();
  useEffect(() => library?.separateNextVisits(), [pathname]);

  useEffect(() => {
    if (!on) return;
    const allowed = () => {
      const { record, signals } = currentConsent();
      return allowedTools(record, signals, { googleAnalytics, postHog: true, visitCounts: true });
    };
    let cancelled = false;
    let cancelIdle = () => {};
    const load = () => {
      cancelIdle = whenIdle(() => {
        import("@/lib/consent/visitor-analytics")
          .then((loaded) => {
            if (cancelled) return;
            library = loaded;
            const { analytics, visitCounts } = allowed();
            loaded.startVisitorAnalytics(
              { key: projectKey, host, cookieDays: analytics && visitCounts ? daysLeft() : null },
              allowed,
            );
          })
          // Blocked or offline: the visit goes uncounted.
          .catch(() => {});
      });
    };
    if (document.readyState === "complete") load();
    else window.addEventListener("load", load, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", load);
      cancelIdle();
    };
  }, [on, projectKey, host, googleAnalytics]);

  return null;
}

/** After an answer the ID ends with it, so repeat visits don't extend it. */
function daysLeft(): number {
  return consentDaysLeft(currentConsent().record, Date.now() / 1000);
}
