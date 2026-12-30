import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { authorName } from "@/lib/site";
import { formatLegalDate, LEGAL_UPDATED, pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Terms of service",
  description:
    "The terms for ReceiptOCR: your account and receipts, plans and payments through Paddle, and checking AI-extracted data before relying on it.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      updated={formatLegalDate(LEGAL_UPDATED.terms)}
      intro={`These terms apply when you use ReceiptOCR, a service run by ${authorName}. By creating an account or using the service, you agree to them.`}
      sections={[
        {
          heading: "The service",
          body: [
            "ReceiptOCR uses AI to read the receipts you upload and turn them into data you can review, edit and export.",
            "AI can misread or miss things. Check the results before you rely on them for accounting, tax or anything else. The checks and warnings we show are a guide, not a guarantee.",
          ],
        },
        {
          heading: "Your account",
          body: [
            "Give accurate details and keep your sign-in secure. You're responsible for activity in your account and in workspaces you own. People you invite to a workspace can see its receipts.",
          ],
        },
        {
          heading: "Your content",
          body: [
            "You keep ownership of the receipts you upload and the data extracted from them. You give us permission to store, process and display them, and to share them with the providers described in our Privacy policy, only as needed to provide the service to you.",
            "Upload only receipts you have the right to share, and nothing unlawful.",
          ],
          links: [{ label: "Privacy policy", href: "/privacy" }],
        },
        {
          heading: "Plans",
          body: [
            "ReceiptOCR has a Free plan and a paid Pro plan. The pricing page shows what each one includes, its limits and its price.",
            "We may change plans, limits or prices. A price change applies from your next billing period, and we'll tell you by email before it does.",
          ],
          links: [{ label: "Pricing", href: "/pricing" }],
        },
        {
          heading: "Payments",
          body: [
            "Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record for all our orders. Paddle provides all customer service inquiries and handles returns.",
            "When you buy Pro, you buy it from Paddle, and Paddle's buyer terms apply alongside these terms.",
            "A subscription renews automatically until you cancel it. You can cancel any time from Settings, Plan and billing; Pro stays on until the end of the period you've paid for. Refunds follow our refund policy.",
          ],
          links: [
            { label: "Refund policy", href: "/refunds" },
            {
              label: "Paddle buyer terms",
              href: "https://www.paddle.com/legal/checkout-buyer-terms",
            },
          ],
        },
        {
          heading: "Acceptable use",
          body: [
            "Don't try to get around usage limits, disrupt or overload the service, access other people's data, or copy the service to build a competing product. We may suspend accounts that break these terms or put the service or other users at risk.",
          ],
        },
        {
          heading: "Availability",
          body: [
            "The service is provided as it is and as available. We don't promise that it will be uninterrupted or error-free, or that extracted data will be correct. We may change or stop features, so export anything you need to keep.",
          ],
        },
        {
          heading: "Ending your use",
          body: [
            "You can stop using ReceiptOCR and delete your account from Settings at any time. Our Privacy policy explains what is deleted.",
          ],
        },
        {
          heading: "Changes and contact",
          body: [
            "If we change these terms, we'll update the date at the top of this page. For significant changes, we'll tell you by email before they take effect.",
            "Questions? Use the support button at the bottom right of this page.",
          ],
        },
      ]}
    />
  );
}
