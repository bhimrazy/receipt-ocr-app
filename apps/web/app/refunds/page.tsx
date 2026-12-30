import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { REFUND_DAYS } from "@/lib/pricing";
import { formatLegalDate, LEGAL_UPDATED, pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Refund policy",
  description: `ReceiptOCR refunds: in full within ${REFUND_DAYS} days of a subscription's first payment. Cancel any time and keep Pro until the period ends.`,
  path: "/refunds",
});

export default function RefundsPage() {
  return (
    <LegalPage
      title="Refund policy"
      updated={formatLegalDate(LEGAL_UPDATED.refunds)}
      intro="This policy covers payments for ReceiptOCR Pro. Paddle.com is our reseller and the merchant of record for every order, so refunds come from Paddle, to the payment method you used."
      sections={[
        {
          heading: `${REFUND_DAYS} days on your first payment`,
          body: [
            `Ask within ${REFUND_DAYS} days of a subscription's first payment and you'll get the full amount back, whether you paid monthly or yearly. The workspace then goes back to the Free plan.`,
            "Later renewals aren't refunded, unless the law gives you a right to one or something went wrong on our side, such as being charged twice or a long outage.",
          ],
        },
        {
          heading: "Cancel any time",
          body: [
            "Cancel from Settings, Plan and billing, and nothing more is charged. Pro stays on until the end of the period you've paid for, then the workspace moves to the Free plan and keeps its receipts.",
          ],
        },
        {
          heading: "How to ask for a refund",
          body: [
            "Reply to the receipt email Paddle sent you, or find your order at paddle.net. You can also use the support button at the bottom right of this page; tell us the email address you paid with.",
          ],
        },
        {
          heading: "Your legal rights",
          body: [
            "Nothing in this policy takes away rights you have under the law where you live. Paddle's buyer terms also apply to your purchase and explain those rights, including the right to withdraw for consumers in the UK, the EU and the EEA.",
          ],
          links: [
            {
              label: "Paddle buyer terms",
              href: "https://www.paddle.com/legal/checkout-buyer-terms",
            },
          ],
        },
      ]}
    />
  );
}
