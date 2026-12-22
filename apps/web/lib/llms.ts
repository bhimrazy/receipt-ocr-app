import { contentLlmsSections } from "@/lib/content";
import { homeFaqs, receiptToCsvFaq } from "@/lib/home-faqs";
import { PRO_PRICE_LABEL } from "@/lib/pricing";
import { OWNER, REPO_URL, homeDescription } from "@/lib/seo";
import { receiptToCsvEnabled, RECEIPT_TO_CSV_PATH } from "@/lib/receipt-to-csv/enabled";
import { isProductionHost, requestHost } from "@/lib/seo-hosts";
import { SITE_NAME, siteUrl } from "@/lib/site";

const abs = (path: string) => new URL(path, siteUrl).toString();

type PageEntry = [label: string, url: string, note: string];

const tool: PageEntry = [
  "Receipt to CSV",
  abs(RECEIPT_TO_CSV_PATH),
  "free reader that runs in the browser, with no account and no upload: the text of a receipt photo and a best guess at merchant, date, total and tax as CSV",
];

/** The page list; read per request so the receipt-to-CSV flag applies. */
const pages = (): PageEntry[] => [
  ["Home", abs("/"), "product overview, how it works, pricing and FAQ"],
  ...(receiptToCsvEnabled() ? [tool] : []),
  [
    "Pricing",
    abs("/pricing"),
    `Free ($0) and Pro (${PRO_PRICE_LABEL.month} a month or ${PRO_PRICE_LABEL.year} a year per workspace, plus tax). The page says whether Pro can be bought yet`,
  ],
  ["Refund policy", abs("/refunds"), "refunds for Pro subscriptions, handled by Paddle"],
  ["FAQ", abs("/#faq"), "file formats, accuracy, where data is stored, export"],
  ["Privacy policy", abs("/privacy"), "what is collected and how it is used"],
  ["Terms of service", abs("/terms"), "the terms of using ReceiptOCR"],
  ["Cookie policy", abs("/cookies"), "which cookies are used and how to change your choice"],
];

const summary = `> ${homeDescription}`;

/** Concise llms.txt (llmstxt.org format). */
export function llmsTxt(): string {
  return [
    `# ${SITE_NAME}`,
    "",
    summary,
    "",
    "Upload a receipt photo or PDF (JPEG, PNG, WebP, HEIC, PDF) and get the merchant, date, line items, tax and total as rows you can check and export as CSV. Receipts with a missing total or date or totals that do not add up are flagged for review, and lines whose numbers do not add up are marked. Receipts are private to a workspace that can be shared with teammates. The web app installs as a PWA on iOS and Android.",
    "",
    "## Pages",
    "",
    ...pages().map(([label, url, note]) => `- [${label}](${url}): ${note}`),
    "",
    ...contentLlmsSections(),
    "## Source and contact",
    "",
    `- [Source code](${REPO_URL}): the source, published for viewing; open an issue there for questions and bugs`,
    `- [Maintainer](${OWNER.url}): ${OWNER.name}`,
    "- Support: the support button on every page reaches us",
    "",
    "## Optional",
    "",
    `- [Full text](${abs("/llms-full.txt")}): product details and FAQ in one file`,
    "",
  ].join("\n");
}

/** llms-full.txt: the concise file plus the FAQ and plan details, all from facts shown on the site. */
export function llmsFullTxt(): string {
  return [
    llmsTxt()
      .replace(/## Optional[\s\S]*$/, "")
      .trimEnd(),
    "",
    "## Plans",
    "",
    "- Free: $0, no credit card. Daily and monthly scan limits per workspace, shared by its members; merchant, items, tax and totals extracted; review flags; searchable receipt history; CSV export. A few members per workspace. Own 1 workspace.",
    `- Pro: ${PRO_PRICE_LABEL.month} a month or ${PRO_PRICE_LABEL.year} a year for one workspace, plus sales tax or VAT (Paddle is the merchant of record). Everything in Free, with a larger monthly scan allowance shared by everyone in the workspace and more members. Own up to 2 workspaces, each upgraded separately. Cancel any time. Current limits, and whether Pro can be bought yet: ${abs("/pricing")}.`,
    "- Custom: no public price. For higher volume, bigger teams and tailored setups: higher limits and more members or workspaces than Pro. Ask through the support form (Plans & limits).",
    "",
    "## FAQ",
    "",
    ...(receiptToCsvEnabled() ? [...homeFaqs, receiptToCsvFaq] : homeFaqs).flatMap((faq) => [
      `### ${faq.q}`,
      "",
      faq.a,
      "",
    ]),
  ].join("\n");
}

/** A plain-text response on the production host, 404 on any other. */
export function llmsResponse(request: Request, body: () => string): Response {
  if (!isProductionHost(requestHost(request.headers))) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  }
  return new Response(body(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    },
  });
}
