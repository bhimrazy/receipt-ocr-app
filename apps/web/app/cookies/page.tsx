import type { Metadata } from "next";
import { CookieSettingsButton } from "@/components/consent/cookie-settings-button";
import { LegalPage } from "@/components/legal-page";
import { ANALYTICS, COOKIE_SETTINGS, NECESSARY, policyCopy } from "@/lib/consent/copy";
import { consentFeatures, turnstileOn } from "@/lib/consent/env";
import { LEGAL_UPDATED, formatLegalDate, pageMetadata } from "@/lib/seo";
import { parsePostHog } from "@/lib/telemetry/posthog-config";

export const metadata: Metadata = pageMetadata({
  title: "Cookie policy",
  description: "Which cookies ReceiptOCR uses, what they are for, and how to change your choice.",
  path: "/cookies",
});

const { googleAnalytics, postHog, visitCounts } = consentFeatures;
const pageCounts = process.env.VERCEL === "1";
const productAnalytics = Boolean(parsePostHog(process.env));

const summary = [
  {
    name: "Sign-in and security",
    purpose: "Keep you signed in, protect your account and help prevent misuse.",
    setBy: "ReceiptOCR",
    lasts: "Up to 400 days",
  },
  {
    name: "Preferences",
    purpose: "Remember your choices, such as your cookie settings.",
    setBy: "ReceiptOCR",
    lasts: "Up to 400 days, or until you clear your browser's data",
  },
  ...(turnstileOn
    ? [
        {
          name: "Bot check",
          purpose: "Tells people from bots on our forms.",
          setBy: "Cloudflare",
          lasts: "Set by Cloudflare",
        },
      ]
    : []),
  ...(postHog
    ? [
        {
          name: ANALYTICS,
          purpose: "Recognises a return visit with a random ID.",
          setBy: "PostHog and ReceiptOCR",
          lasts: googleAnalytics
            ? "About 6 months, only if you accept"
            : "About 6 months at a time, or until you decline",
        },
      ]
    : []),
  ...(googleAnalytics
    ? [
        {
          name: ANALYTICS,
          purpose: "Counts visits, only if you accept.",
          setBy: "Google",
          lasts: "Up to 2 years, or until you turn it off",
        },
      ]
    : []),
];

export default function CookiesPage() {
  return (
    <LegalPage
      intro="This page says how ReceiptOCR uses cookies and similar browser storage, and how to change your choice."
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
            ...(visitCounts || googleAnalytics
              ? [policyCopy.collected(consentFeatures), policyCopy.choice(consentFeatures)]
              : []),
            ...(pageCounts
              ? [
                  `Vercel Web Analytics also counts visits to public pages, under the same switch. It sets no cookies and tells visits apart with a hash of the request that it discards after 24 hours.`,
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
                  `Use ${COOKIE_SETTINGS}, below, in the footer or in the account menu, to change your choice at any time. We save it for 6 months. Clearing your browser's cookies clears it too. Turning analytics off deletes its cookies.`,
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

      <h2 className="mt-12 text-lg font-semibold tracking-tight">Cookies we use</h2>
      <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
        {summary.map((row) => (
          <li className="p-4 text-sm leading-6" key={`${row.name} ${row.setBy}`}>
            <h3 className="font-medium text-foreground">{row.name}</h3>
            <p className="text-muted-foreground">{row.purpose}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Set by {row.setBy} · {row.lasts}
            </p>
          </li>
        ))}
      </ul>
    </LegalPage>
  );
}
