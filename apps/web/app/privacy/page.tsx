import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { gaMeasurementId, turnstileOn } from "@/lib/consent/env";
import { newsletterEnabled, newsletterListEnabled } from "@/lib/env";
import { logStorageName } from "@/lib/processors";
import { parsePostHog } from "@/lib/telemetry/posthog-config";
import { parseSentryDsn } from "@/lib/telemetry/sentry-config";
import { formatLegalDate, LEGAL_UPDATED, pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Privacy policy",
  description:
    "What ReceiptOCR collects, who processes it (Gemini, Claude and, if enabled, Groq or OpenAI), how long it is kept and how to delete it.",
  path: "/privacy",
});

const googleAnalytics = Boolean(gaMeasurementId);
const errorReporting = Boolean(parseSentryDsn(process.env.SENTRY_DSN));
const productAnalytics = Boolean(parsePostHog(process.env));
const logStorage = logStorageName(
  process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
);
// Vercel Web Analytics runs only in Vercel builds.
const pageCounts = process.env.VERCEL === "1";
// Said only where backups are set up (docs/production-environment.md, Database backups).
const databaseBackups = Boolean(process.env.BACKUP_S3_BUCKET?.trim());

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated={formatLegalDate(LEGAL_UPDATED.privacy)}
      intro="ReceiptOCR scans the receipts you upload and turns them into data you can check and export. This policy explains what we collect, who processes it on our behalf, and how you can remove it."
      sections={[
        {
          heading: "What we collect",
          body: [
            "Account details: your name, email address and password (stored only as a hash). If you sign in with Google or GitHub, we receive your name, email address and profile picture from that provider.",
            "Receipts: the photos and PDFs you upload and the data we extract from them, such as merchant, date, line items, tax, total, category and a confidence score, plus any corrections you make. Files are stored, and sent to the AI provider, as you upload them: your browser re-encodes most photos, which removes details such as the camera model and location, but a PDF, or a photo it can't re-encode, keeps whatever is embedded in it.",
            "Workspace details: the workspaces you create or join, their members and the invitations you send.",
            "Sign-in security: if you turn on two-step sign-in, the secret behind your authenticator app's codes and your backup codes, both encrypted. When you confirm it's you before an important change, a record of when, how (passkey, app code, backup code or emailed code), what it was for, whether it worked and the IP address, kept for 90 days; an emailed code is stored only as a one-way hash and expires after 10 minutes.",
            "Passkeys: if you add one, its public key, a credential ID, the authenticator model when your device shares it, whether it syncs between your devices, and when you added it. Your fingerprint, face or device PIN never leave your device.",
            "Messages: if you write to us through the support button, your name, email address and message and, when you are signed in, your account, your current workspace and the receipt a problem report is about. We store the message and email our support mailbox a notice with your name, email address and topic so we can reply; the notice never contains your message. We send one automatic reply to that address to confirm we got it (at most one a day per address); it contains your first name and topic, never your message, and the name and address used for it are deleted once it is sent or we stop trying.",
            ...(newsletterEnabled
              ? [
                  "Product updates list: only if you ask for it, with the form on the home page or the unticked box at sign-up. Joining takes two steps: we email a link to the address you entered, and it is added to the list only when that link is used (it expires after 48 hours). Until you use a link in that email, our database adds only a one-way hash of the address, kept for a few days to limit how many of these emails one address gets, and, if you ticked the box at sign-up, a record of the task that sends the email, which holds your account ID and not your address. The list holds your email address and whether you are subscribed, kept by our email delivery provider, and is used only to send occasional product updates (a few a year). Every email has an unsubscribe link. Unsubscribing, from that first email too, keeps the address there marked as unsubscribed, so it isn't mailed again even if someone enters it in the form; to join again or have it deleted, write to us through the support button. Having an account doesn't put you on the list.",
                ]
              : []),
            ...(newsletterListEnabled("on_device")
              ? [
                  '"Email me if you build it" list: only if you tick that box under the question on the pricing page and enter your address. It joins the same way as the product updates list, is a separate list, and is used only to send one email if we build what the question describes. Your address is never stored or sent with your answer to the question.',
                ]
              : []),
            "Answer to the pricing page question: if you answer the short question about reading receipts on your phone, we record your answer and the page you answered on, not who you are. It is kept only in our server logs, with no account, workspace or IP address.",
            "Technical data: a session cookie that keeps you signed in and a few other necessary cookies (all listed in the cookie policy), server logs (such as which request was made, when, and any errors) that we use to run the service and investigate errors, and short-lived counters that limit how often we send account emails and contact-form replies to one address or from one IP address, and how often one network can answer the pricing page question (each holds a one-way hash, not the address itself; the pricing one also changes daily).",
          ],
        },
        {
          heading: "How we use it",
          body: [
            "To run the service: sign you in, scan your receipts, store your history, let you edit and export it, and send account emails such as password resets and workspace invitations.",
            "To keep the service working and secure, for example by enforcing usage limits and investigating errors.",
            "To reply when you contact us.",
            ...(googleAnalytics || pageCounts
              ? [
                  "To count visits to our public pages and see which ones help people, as described under Cookies and analytics.",
                ]
              : []),
            ...(productAnalytics
              ? [
                  "To understand which features are used, so we know what to improve, from a few named events and never your receipts (see PostHog below).",
                ]
              : []),
            "We don't sell your data, and we don't use it for advertising.",
          ],
        },
        {
          heading: "Who processes your data",
          body: [
            "Google (Gemini API) and Anthropic (Claude API): every receipt file you upload is sent to an AI model from one of these providers, which scans it and returns the extracted data. We choose the models and the order they are tried in, and we may change them. A file goes to the next provider only if the first can't scan it, for example because it is slow, busy or unavailable, declines the file, can't take its type or size, or returns an answer we can't use. If a scan is retried, the file may be sent again. Each provider handles the file under the terms of its paid API. Under those terms, neither provider uses your receipts to train its models, and each keeps a copy for a limited time only to check for misuse.",
            "Groq (GroqCloud API), only if we or your workspace turn it on: the receipt file is sent to a model Groq hosts, which scans it the same way. Groq doesn't keep the file or the result by default, but may log them for up to 30 days to keep the service reliable and to check for misuse, stored in the United States. On our own Groq account we turn on Groq's zero data retention setting, which stops that logging.",
            "OpenAI (OpenAI API), only if we or your workspace turn it on: the receipt file is sent to a model OpenAI hosts, which scans it the same way. OpenAI doesn't use data sent to its API to train its models unless a customer opts in, and we don't. It may keep requests and responses for up to 30 days to check for abuse, and longer where the law requires it or where that is reasonably necessary to protect its services or others from harm. We ask OpenAI not to store the response for reuse. Zero data retention is available only with OpenAI's prior approval and is not part of this setup.",
            "Hosting, database and file storage providers store your account details, receipt data and files on our behalf.",
            "An email delivery provider sends account emails such as password resets and invitations" +
              (newsletterEnabled ? ", and keeps the product updates list." : "."),
            "Paddle (Paddle.com Market Ltd), only when a workspace owner buys or manages Pro: Paddle is our reseller and the merchant of record for every order. It runs the checkout, takes the payment, charges the right sales tax or VAT, sends receipts and invoices, and handles refunds, under its own privacy policy. Paddle receives your email address, your payment details and your country or address for tax. We never see or store your card details. Paddle sends us the subscription's status, its plan and billing period, and its Paddle ids, which we keep to decide which workspaces are on Pro.",
            ...(logStorage
              ? [
                  `${logStorage} stores a copy of our server logs so we can search them when investigating errors: which request was made, when, how long it took and how it ended, the IDs of the account, workspace and receipt involved, the AI model used and its token counts, and error types. The logs never contain your receipt files or their contents, your email address, your IP address or your messages.`,
                ]
              : []),
            ...(errorReporting
              ? [
                  "Sentry, to tell us when something breaks: for an error on our servers or in your browser, it receives the type of error, where in our code it happened, the page or API route (without query strings, and with IDs and tokens in the address removed), your browser and operating system names, and a request ID. It doesn't receive your email address, cookies, receipt files or their contents, or error messages that could contain them. Your browser connects to Sentry directly to send a report, so Sentry sees your IP address; we set it not to store it.",
                ]
              : []),
            ...(productAnalytics
              ? [
                  "PostHog, to see which features people use: our servers (never your browser) send it a few named events, such as signing up (and, for a sign-up that began on our receipt-to-CSV page, that page's name, unless your browser sends Global Privacy Control or Do Not Track), opening the app (at most once a day, and not if your browser sends either of those signals), uploading or scanning a receipt, correcting one (which fields you changed, never what they say), exporting a CSV and reaching a plan limit, each with your account's random ID, your workspace's ID and details like the upload mode, plan and AI model. It also receives your approximate location (country, region and city), which our host works out from your connection. It never receives your name, email address, IP address, cookies, receipts or what's on them, and nothing is sent while an administrator is signed in as you for support.",
                ]
              : []),
            "Google and GitHub, only if you choose to sign in with them.",
            ...(pageCounts
              ? [
                  "Vercel Web Analytics: counts visits to our public pages (home, pricing, use-case and guide pages, sign-in, sign-up and legal pages, and the receipt-to-CSV page once it is live) without cookies. Vercel receives the page address without its query string, the referring site, and your IP address and browser details, which it uses to tell visits apart with a hash it discards after 24 hours. It never runs inside the app.",
                ]
              : []),
            ...(googleAnalytics
              ? [
                  "Google Analytics: only if you accept analytics cookies, on the same public pages. Google receives the page address without its query string, your IP address and browser details, and sets the _ga cookies. Ads features and Google signals are off.",
                ]
              : []),
            ...(turnstileOn
              ? [
                  "Cloudflare Turnstile: to tell people from bots, the sign-up, sign-in, password reset, contact and product updates forms run a Cloudflare Turnstile check. Cloudflare receives your IP address and browser details such as user agent and screen settings, and may set a cookie, under its own terms.",
                ]
              : []),
            "Only you and the people you invite to your workspace can see its receipts. ReceiptOCR administrators can access an account only to handle a support request. If you lose your authenticator app and backup codes, an administrator can reset two-step sign-in for you after checking it's you; they never see your codes or the secret behind them.",
          ],
        },
        {
          heading: "How long we keep it",
          body: [
            "We keep your account and receipts until you delete them.",
            "Deleting a receipt removes it, its extracted data and its original file.",
            "Deleting your account from Settings removes your account and every workspace where you are the only member, with all of its receipts and files. Receipts you uploaded to a workspace shared with other people stay in that workspace, without your name on them, because they belong to the workspace. If you are the only owner of a shared workspace, make another member an owner first.",
            "We keep a support message for 12 months after we close it and then delete it. A message we haven't closed is deleted 12 months after you sent it or after we last changed its status. Deleting your account deletes the messages you sent while signed in and those sent from your account's email address. The notices in our support mailbox aren't deleted with them; ask through the support button and we'll remove them.",
            "We keep a workspace's subscription record (its status, plan, billing period and Paddle ids) and the billing notices Paddle sends us for as long as the workspace exists, and afterwards as a billing record that no longer names the workspace. Paddle keeps its own order and tax records as merchant of record.",
            "For billing and to enforce plan limits, we keep a usage record of each time the AI scanned a receipt: which model, how many tokens, the estimated cost and when. It holds no receipt contents or images. It stays after you delete the receipt, the workspace or your account, but is then no longer linked to them or to you.",
            "Sign-in records: a signed-in session (with the IP address and browser it was opened from) is deleted a day after it expires, and an emailed confirmation code a day after it expires. The record of each time you confirmed it's you (when, the method, what it was for, the outcome and the IP address) is kept for 90 days, to spot attempts to break in.",
            "A workspace invitation is deleted 30 days after it expires, whether it was accepted, declined, cancelled or never answered.",
            `Records of our background tasks, such as sending an email, are deleted 30 days after they finish, or 90 days after they fail or are cancelled. The record that we sent your welcome email is kept while your account exists, so you get it only once.${newsletterEnabled ? " The record of sending the product updates email you asked for at sign-up holds your account ID, not your email address, and is deleted 30 days after it finishes, or 90 days after it fails for good or is cancelled." : ""} The record that a check of every receipt ran is kept so it runs once; it holds no personal data. The task that sends an automatic reply to the contact form holds your email address and name only until it ends.`,
            "We keep a log of actions ReceiptOCR administrators take on accounts and workspaces (who acted, on what, why and from which IP address) for 2 years. Deleting your account doesn't remove entries that name you, either as the administrator who acted or as the account acted on: they keep the email address they were recorded with until the 2 years are up.",
            ...(databaseBackups
              ? [
                  "Backups: we keep encrypted copies of the database (your account, workspaces and receipts' extracted data, not the receipt files or sign-in sessions) in separate storage, to recover from a fault. Most copies are kept for 7 days, weekly ones for 4 weeks and monthly ones for 90 days. Something you delete leaves the app at once and leaves the backups as those copies expire, within 90 days. Until then we don't use it for anything, and if we ever restore a copy we delete again whatever was deleted after it was made.",
                ]
              : []),
          ],
        },
        {
          heading: "Cookies and analytics",
          body: [
            googleAnalytics
              ? "We use necessary cookies to run the service, and Google Analytics cookies only if you accept them in the cookie banner or Cookie settings."
              : "We use only necessary cookies, which keep you signed in, protect sign-in and remember your choices. We don't use advertising or tracking cookies.",
            `Google Analytics and page counts never run inside the app or the admin area. We honour Global Privacy Control as a request not to sell or share your data, and Do Not Track as a request not to be measured: either one turns off Google Analytics${productAnalytics ? ", page counts and the PostHog event for opening the app" : " and page counts"}.`,
            "You can change or withdraw your choice at any time with Cookie settings in the footer, the sign-in pages and the account menu. The cookie policy lists every cookie and storage key, what it does and how long it lasts.",
          ],
          links: [{ label: "Cookie policy", href: "/cookies" }],
        },
        {
          heading: "Your choices",
          body: [
            "Export: download any receipt, or everything in your workspace, as a CSV at any time.",
            "Correct: edit the merchant, date, category, currency and amounts on any receipt.",
            "Delete: remove any receipt, or your whole account, from the app.",
            "Ask: use the support button at the bottom right of this page to request a copy of your data or to ask about anything in this policy.",
          ],
        },
        {
          heading: "Changes",
          body: [
            "If we change this policy, we'll update the date at the top of this page. If a change significantly affects how we use your data, we'll tell you by email before it takes effect.",
          ],
        },
      ]}
    />
  );
}
