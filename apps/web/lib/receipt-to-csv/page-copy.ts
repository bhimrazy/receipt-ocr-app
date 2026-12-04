import { SUMOOCR_TINY } from "@receipt-ocr/ocr-local";
import { SITE_NAME } from "@/lib/site";

/** The page's static copy, shared by what it shows, its JSON-LD and the tests. */

export const PAGE_TITLE = "Receipt to CSV: Free, Private, No Upload";
export const PAGE_DESCRIPTION =
  "Turn a receipt photo into text and a CSV, free. It reads on your device, so the photo is never uploaded. No account, no email.";

const modelFile = (name: string) => `${SUMOOCR_TINY.baseUrl}${name}`;

/** Shipped with the model files, byte for byte (Apache-2.0 asks that the NOTICE travels with them). */
export const MODEL_LICENSE_URL = modelFile("LICENSE");
export const MODEL_NOTICE_URL = modelFile("NOTICE");
/** The npm package ships no licence file; its upstream one is the MIT text it is released under. */
export const ORT_LICENSE_URL = "https://github.com/microsoft/onnxruntime/blob/main/LICENSE";

export type Faq = { q: string; a: string };

/** The visible FAQ and its FAQPage JSON-LD; keep them one list. */
export const FAQS: Faq[] = [
  {
    q: "Is it really free?",
    a: "Yes. There's no account, no email and no limit. It runs on your device, so it costs us nothing per read.",
  },
  {
    q: "Is my receipt uploaded?",
    a: "No. The reader runs in your browser. Your photo and its text stay in this tab and are gone when you close it. You can check: open your browser's developer tools, go to the Network tab and read a receipt.",
  },
  {
    q: "What does it read?",
    a: "Every line of printed text, with a best guess at the merchant, date, total and tax. It doesn't read line items into columns or check that the numbers add up; a free account does.",
  },
  {
    q: "Which languages work?",
    a: "English and other languages written in the Latin alphabet. It doesn't read Devanagari, Chinese, Arabic or other scripts.",
  },
  {
    q: "Why is the first read slower?",
    a: "Your browser downloads the reader once. After that it starts at once, and a read takes about a second on a recent laptop. Phones can take longer.",
  },
  {
    q: "How accurate is it?",
    a: "On clear photos it reads most text correctly, but it can miss faded or crumpled lines and split a number in two. The best guesses are simple rules, so check them against the photo.",
  },
  {
    q: "What reads the receipt?",
    a: "SumoOCR tiny, an open text-recognition model by Docsumo based on PaddleOCR, released under the Apache License 2.0. It runs on ONNX Runtime Web (MIT License). The licence and notice files are linked at the bottom of this page.",
  },
  {
    q: "Does the CSV open in Excel or Google Sheets?",
    a: "Yes. It's a standard UTF-8 CSV with one row: merchant, date, currency, tax and total.",
  },
];

export type CompareRow = { label: string; free: string; account: string };

/** "This free reader, or a free account"; `limits` is the free plan's scan line. */
export function compareRows(limits: string): CompareRow[] {
  return [
    {
      label: "Reads",
      free: "Text lines, on your device",
      account: "Every field and line item, with AI",
    },
    {
      label: "Fields",
      free: "Best guess at merchant, date, total and tax",
      account: "Merchant, date, items, tax, service charge, discount, total, currency",
    },
    { label: "Checks", free: "None", account: "Flags lines and totals that don't add up" },
    {
      label: "Languages",
      free: "Latin script (English, Spanish, Indonesian and others)",
      account: "Also Devanagari and other scripts",
    },
    {
      label: "Your photo",
      free: "Never leaves your device",
      account: "Sent to our servers and AI provider to be read, kept in your workspace",
    },
    { label: "Keeps", free: "Nothing. Close the tab and it's gone", account: "Searchable history" },
    {
      label: "Export",
      free: "This receipt as CSV",
      account: "Any selection or your whole history as one CSV",
    },
    { label: "Limits", free: "None", account: limits },
    { label: "Price", free: "Free", account: "Free" },
  ];
}

/** `WebApplication` and `FAQPage`, mirroring what the page shows. */
export function pageJsonLd(url: string) {
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: `Receipt to CSV · ${SITE_NAME}`,
      url,
      description: PAGE_DESCRIPTION,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Any (web browser)",
      browserRequirements: "Requires JavaScript and WebAssembly",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQS.map((faq) => ({
        "@type": "Question",
        name: faq.q,
        acceptedAnswer: { "@type": "Answer", text: faq.a },
      })),
    },
  ];
}
