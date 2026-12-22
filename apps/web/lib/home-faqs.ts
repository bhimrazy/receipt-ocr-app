import { PRO_PRICE_LABEL } from "./pricing";

// Shared by the landing page FAQ, its FAQPage JSON-LD and llms-full.txt.
export const homeFaqs = [
  {
    q: "What file formats can I upload?",
    a: "JPEG, PNG, WebP, HEIC or PDF. Phone photos are shrunk in your browser before upload; PDFs up to 4 MB.",
  },
  {
    q: "How accurate is the extraction?",
    a: "No reader gets every receipt right, so every receipt is checked: when amounts don't add up, or the total, date or currency is missing, it goes to Needs review with the reason. You can correct the merchant, date, currency, tax, total and other details before you export. Line items can't be edited yet.",
  },
  {
    q: "Where is my receipt data stored?",
    a: "Receipt files are kept in private cloud storage and the extracted data in our database. Receipts are scanned by AI models from the providers named in the privacy policy. You can export your data at any time.",
  },
  {
    q: "Is it really free to start?",
    a: `Yes. The free plan needs no credit card and includes a daily and monthly allowance of receipt scans. When a workspace needs more, Pro is ${PRO_PRICE_LABEL.month} a month or ${PRO_PRICE_LABEL.year} a year for that workspace, and you can cancel any time.`,
  },
  {
    q: "Can I export what gets extracted?",
    a: "Yes. Any receipt exports as CSV with its line items, and the Receipts list exports every receipt that matches your filters as one CSV.",
  },
  {
    q: "Is there an iPhone or Android app?",
    a: "ReceiptOCR is a progressive web app (PWA): install it from your browser and it opens from your home screen like any app, with no app store download. On Android and desktop Chrome, tap Get the app at the bottom of this page (or Install app in the account menu); on iPhone, in Safari tap Share (or ••• then Share), then Add to Home Screen.",
  },
];

/** Joins the landing FAQ, its JSON-LD and llms-full.txt only while the receipt-to-CSV page is on. */
export const receiptToCsvFaq = {
  q: "Can I try it without an account?",
  a: "Yes. The free Receipt to CSV reader runs in your browser: it reads the text of a receipt photo and guesses the merchant, date, total and tax, with no upload. A free account reads every field and line item with AI.",
};
