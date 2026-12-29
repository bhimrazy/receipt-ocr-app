import type { Metadata } from "next";
import { CookieSettingsButton } from "@/components/consent/cookie-settings-button";
import { LegalPage } from "@/components/legal-page";
import { entriesFor, type StorageCategory, type StorageEntry } from "@/lib/consent/cookies";
import {
  ANALYTICS,
  COOKIE_SETTINGS,
  NECESSARY,
  VISIT_COUNTS,
  analyticsCookieName,
  policyCopy,
} from "@/lib/consent/copy";
import { consentFeatures, turnstileOn } from "@/lib/consent/env";
import { LEGAL_UPDATED, formatLegalDate, pageMetadata } from "@/lib/seo";
import { parsePostHog } from "@/lib/telemetry/posthog-config";

export const metadata: Metadata = pageMetadata({
  title: "Cookie policy",
  description:
    "Every cookie and storage key ReceiptOCR uses, what it is for, how long it lasts, and how to change your choice.",
  path: "/cookies",
});

const { googleAnalytics, postHog, visitCounts } = consentFeatures;
const pageCounts = process.env.VERCEL === "1";
const productAnalytics = Boolean(parsePostHog(process.env));

const categoryTitle: Record<StorageCategory, string> = {
  necessary: NECESSARY,
  analytics: "Analytics (only if you accept)",
  marketing: "Marketing",
};

const kindLabel: Record<StorageEntry["kind"], string> = {
  cookie: "Cookie",
  localStorage: "Local storage",
  sessionStorage: "Session storage",
  cache: "Cache storage",
};

export default function CookiesPage() {
  const entries = entriesFor({ turnstile: turnstileOn, googleAnalytics, postHog });
  const groups = (["necessary", "analytics", "marketing"] as const)
    .map((category) => ({ category, items: entries.filter((e) => e.category === category) }))
    .filter((group) => group.items.length > 0);

  return (
    <LegalPage
      intro="This page says which cookies and browser storage ReceiptOCR uses and how to change your choice. The full list is at the bottom, generated from the same list the app is checked against."
      sections={[
        {
          heading: NECESSARY,
          body: [
            "These keep you signed in, protect forms, remember your choices, including your answer about analytics, and make the signed-in app show your data correctly. They are always on. Your browser can block them, but signing in won't work without them.",
          ],
        },
        {
          heading: ANALYTICS,
          body: [
            ...(visitCounts
              ? [{ label: VISIT_COUNTS, text: policyCopy.visitCounts(consentFeatures) }]
              : []),
            ...(googleAnalytics || postHog
              ? [
                  {
                    label: analyticsCookieName(consentFeatures),
                    text: policyCopy.analyticsCookie(consentFeatures),
                  },
                ]
              : []),
            ...(pageCounts
              ? [
                  `Vercel Web Analytics also counts visits to public pages, under the same ${VISIT_COUNTS} switch. It sets no cookies and tells visits apart with a hash of the request that it discards after 24 hours.`,
                ]
              : []),
            visitCounts || googleAnalytics
              ? `None of this runs inside the app or the admin area${productAnalytics ? ". There, our servers record a few product events, such as a receipt being scanned, without any cookie" : ""}.`
              : "We don't measure visits.",
          ],
        },
        { heading: "Marketing", body: ["None. We don't use advertising cookies."] },
        {
          heading: "Your choice",
          body:
            visitCounts || googleAnalytics
              ? [
                  `Use ${COOKIE_SETTINGS}, below, in the footer or in the account menu, to accept, decline or turn off all analytics on our public pages. Your choice is saved for 6 months. Turning analytics off deletes the analytics cookies.`,
                  `${policyCopy.signals}${productAnalytics ? " Inside the app, those signals turn off only the event for opening the app." : ""}`,
                ]
              : ["There is nothing optional to turn on or off."],
          links: [{ label: "Privacy policy", href: "/privacy" }],
        },
      ]}
      title="Cookie policy"
      updated={formatLegalDate(LEGAL_UPDATED.cookies)}
    >
      <div className="mt-6">
        <CookieSettingsButton variant="secondary" />
      </div>

      <h2 className="mt-12 text-lg font-semibold tracking-tight">Everything we store</h2>
      {groups.map((group) => (
        <section
          aria-labelledby={`cookies-${group.category}`}
          className="mt-6"
          key={group.category}
        >
          <h3
            className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground"
            id={`cookies-${group.category}`}
          >
            {categoryTitle[group.category]}
          </h3>
          <ul className="mt-3 flex flex-col gap-3">
            {group.items.map((entry) => (
              <li
                className="rounded-xl border border-border bg-card p-4"
                key={`${entry.kind} ${entry.name}`}
              >
                <p className="break-words font-mono text-sm text-foreground">{entry.name}</p>
                {entry.note && <p className="mt-0.5 text-xs text-muted-foreground">{entry.note}</p>}
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{entry.purpose}</p>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="inline text-muted-foreground">Type: </dt>
                    <dd className="inline text-foreground">{kindLabel[entry.kind]}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted-foreground">Set by: </dt>
                    <dd className="inline text-foreground">{entry.setBy}</dd>
                  </div>
                  <div>
                    <dt className="inline text-muted-foreground">Lasts: </dt>
                    <dd className="inline text-foreground">{entry.duration}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </LegalPage>
  );
}
