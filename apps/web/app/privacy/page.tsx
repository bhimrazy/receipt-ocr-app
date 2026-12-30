import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { ANALYTICS, COOKIE_SETTINGS, NECESSARY, policyCopy } from "@/lib/consent/copy";
import { consentFeatures, turnstileOn } from "@/lib/consent/env";
import { newsletterEnabled } from "@/lib/env";
import { logStorageName } from "@/lib/processors";
import { parsePostHog } from "@/lib/telemetry/posthog-config";
import { parseSentryDsn } from "@/lib/telemetry/sentry-config";
import { formatLegalDate, LEGAL_UPDATED, pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Privacy policy",
  description:
    "What ReceiptOCR collects, why, which companies handle it, how long it is kept and how to delete it.",
  path: "/privacy",
});

const { googleAnalytics, visitCounts } = consentFeatures;
const analytics = googleAnalytics || visitCounts;
const productAnalytics = Boolean(parsePostHog(process.env));
const monitoring = [
  logStorageName(
    process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  ),
  parseSentryDsn(process.env.SENTRY_DSN) && "Sentry",
  productAnalytics && "PostHog",
  // Vercel Web Analytics runs only in Vercel builds.
  process.env.VERCEL === "1" && "Vercel Web Analytics",
  googleAnalytics && "Google Analytics",
].filter((name) => typeof name === "string");
// Said only where backups are set up (docs/production-environment.md, Database backups).
const databaseBackups = Boolean(process.env.BACKUP_S3_BUCKET?.trim());

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated={formatLegalDate(LEGAL_UPDATED.privacy)}
      intro="ReceiptOCR turns the receipts you upload into data you can check and export. This page explains what we collect, why, who handles it and how to delete it."
      sections={[
        {
          heading: "What we collect",
          body: [
            {
              label: "Account",
              text: "Your name, email address and password, which we never store in readable form. If you sign in with Google or GitHub, they share your name, email address and profile picture with us.",
            },
            {
              label: "Receipts",
              text: "The photos and PDFs you upload, the data we read from them and your corrections. We remove hidden details, such as where a photo was taken, from most photos but not from PDFs.",
            },
            { label: "Workspaces", text: "The workspaces you use, their members and invitations." },
            {
              label: "Security",
              text: "Sign-in records, with your IP address and browser, and what we need for passkeys or two-step sign-in if you turn them on.",
            },
            {
              label: "Messages",
              text: "What you send us through the support button, with your name and email address.",
            },
            ...(newsletterEnabled
              ? [
                  {
                    label: "Email updates",
                    text: "Your email address, only if you ask for them and confirm it.",
                  },
                ]
              : []),
            {
              label: "Billing",
              text: "Your plan and subscription status. We never see your card details.",
            },
            {
              label: "Usage and technical data",
              text: "Pages viewed, features used, browser details, approximate location, answers to short questions on our site, logs and error reports.",
            },
          ],
        },
        {
          heading: "Why we use it",
          body: [
            `We use your data to run the service, keep it secure, fix problems, reply to you${newsletterEnabled ? ", send updates you asked for" : ""} and see how ReceiptOCR is used so we can make it better.`,
            "We don't sell your data or use it for advertising.",
          ],
        },
        {
          heading: "Who handles it",
          body: [
            "We share data only with companies that help us run ReceiptOCR, and only what each one needs.",
            {
              label: "AI scanning",
              text: "Your receipt files are sent to one or more AI providers: Anthropic, Google, Groq or OpenAI. Under their business terms they don't use your receipts to train their models, and they may keep a copy for a limited time, for example to check for misuse.",
            },
            {
              label: "Hosting and email",
              text: "Our hosting, database, file storage and email providers store and send data for us.",
            },
            {
              label: "Payments",
              text: "Paddle is our reseller and the merchant of record for every order. It receives your email address, payment details and the country or address needed for tax, under its own privacy policy.",
            },
            ...(monitoring.length > 0
              ? [
                  {
                    label: "Monitoring and analytics",
                    text: `We use ${new Intl.ListFormat("en-GB").format(monitoring)} to find problems and see how ReceiptOCR is used. They get technical and usage data, never your name, email address or what's on your receipts.`,
                  },
                ]
              : []),
            ...(turnstileOn
              ? [
                  {
                    label: "Bot check",
                    text: "Cloudflare checks that our forms are used by people. It receives your IP address and browser details.",
                  },
                ]
              : []),
            { label: "Sign-in", text: "Google or GitHub, only if you use them to sign in." },
            "People in your workspace can see its receipts. Our administrators access an account only to help with a support request, and each time is logged. We may also share data when the law requires it.",
          ],
        },
        {
          heading: "Where it is kept",
          body: [
            "ReceiptOCR and its database are hosted in the United States. Some providers may process data in other countries.",
          ],
        },
        {
          heading: "How long we keep it",
          body: [
            {
              label: "Account and receipts",
              text: "Until you delete them. Deleting your account also deletes every workspace where you are the only member. Receipts you added to a shared workspace stay there, without your name.",
            },
            {
              label: "Support messages",
              text: "For 12 months after they are closed or last updated. The email notices we get about them may stay longer; ask us to delete them.",
            },
            {
              label: "Sign-in and invitation records",
              text: "Deleted within 90 days of expiring.",
            },
            {
              label: "Administrator actions",
              text: "For 2 years, with the email address of the account they were about, even after it is deleted.",
            },
            {
              label: "Billing and usage records",
              text: "Kept as business records. After you delete your account or workspace they no longer name it, and they never hold what's on your receipts.",
            },
            ...(newsletterEnabled
              ? [
                  {
                    label: "Email updates",
                    text: "Until you ask us to delete your address. If you unsubscribe, we keep it only so we don't email you again.",
                  },
                ]
              : []),
            ...(databaseBackups
              ? [{ label: "Backups", text: "Deleted data leaves our backups within 90 days." }]
              : []),
          ],
        },
        {
          heading: "Cookies and analytics",
          body: [
            {
              label: NECESSARY,
              text: "A few cookies keep you signed in, protect forms and remember your choices. They are always on.",
            },
            ...(analytics
              ? [
                  {
                    label: ANALYTICS,
                    text: [
                      policyCopy.collected(consentFeatures),
                      policyCopy.choice(consentFeatures),
                      ...(consentFeatures.postHog ? [policyCopy.linked] : []),
                    ].join(" "),
                  },
                  `You can change your choice in ${COOKIE_SETTINGS} at any time.`,
                ]
              : []),
            ...(productAnalytics
              ? [
                  "Inside the app, we record which features you use and your approximate location, linked to a random account ID. This uses no cookies, so Cookie settings doesn't change it.",
                ]
              : []),
          ],
          links: [{ label: "Cookie policy", href: "/cookies" }],
        },
        {
          heading: "Your choices",
          body: [
            "In the app you can export your receipts as a CSV, correct them, and delete them or your whole account.",
            "You can also ask us for a copy of your data, or to correct or delete it. Depending on where you live, you may have other rights, such as objecting to how we use your data or complaining to your data protection authority.",
          ],
        },
        {
          heading: "Changes",
          body: [
            "If we change this policy, we'll update the date at the top of this page. If a change significantly affects how we use your data, we'll tell you by email before it takes effect.",
          ],
        },
        {
          heading: "Contact",
          body: [
            "Questions or requests about your data? Use the support button at the bottom right of this page.",
          ],
        },
      ]}
    />
  );
}
