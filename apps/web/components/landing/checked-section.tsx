import { ArrowRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { checkedReceipt } from "@/lib/landing-examples";
import { RECEIPT_TO_CSV_PATH } from "@/lib/receipt-to-csv/enabled";
import { repoUrl } from "@/lib/site";

type Fact = { label: string; title: string; body: string; link?: { href: string; label: string } };

// Each fact is backed by shipped code; see the claims audit in docs/plans/2026-12-11-landing-redesign-spec.md.
const facts = (tryIt: boolean): Fact[] => [
  tryIt
    ? {
        label: "On your device",
        title: "Try it without an account",
        body: "The free reader runs in your browser. Your photo is not uploaded.",
        link: { href: RECEIPT_TO_CSV_PATH, label: "Open the free reader" },
      }
    : {
        label: "Duplicates",
        title: "Possible duplicates flagged",
        body: "A receipt that looks like one you already added goes to Needs review, with a link to the earlier one.",
      },
  {
    label: "Private",
    title: "Camera location removed",
    body: "Your browser re-encodes each photo it can open before upload, which drops camera location data. Other files upload unchanged.",
  },
  {
    label: "Yours",
    title: "Export any time",
    body: "One receipt or your whole filtered history, as one CSV.",
  },
  {
    // The licence is view-only, so this is "public source", never "open source" (lib/site.ts).
    label: "Public source",
    title: "Read the code",
    body: "The source is public on GitHub.",
    link: { href: repoUrl, label: "Source on GitHub" },
  },
];

export function CheckedSection({ tryIt }: { tryIt: boolean }) {
  return (
    <section
      aria-labelledby="checked-heading"
      className="border-t border-border px-5 py-16 md:py-24"
    >
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <p className="font-mono text-xs tracking-[0.18em] text-primary uppercase">
            Checked, not just read
          </p>
          <h2
            className="mt-3 text-3xl font-bold tracking-tight text-balance md:text-4xl"
            id="checked-heading"
          >
            See what needs a second look before it reaches your books
          </h2>
          <p className="mt-4 text-pretty text-muted-foreground md:text-lg md:leading-8">
            Lines and totals are added up for you. When they disagree, or the total, date or
            currency is missing, the receipt goes to Needs review with the reason in plain words.
          </p>
        </div>

        <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <PaperReceipt />
          <ul className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2">
            {facts(tryIt).map((fact) => (
              <li className="flex flex-col bg-card p-5 sm:p-6" key={fact.label}>
                <p className="font-mono text-2xs tracking-[0.14em] text-primary uppercase">
                  {fact.label}
                </p>
                <h3 className="mt-2 font-semibold">{fact.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{fact.body}</p>
                {fact.link ? (
                  <Link
                    className="mt-1 inline-flex min-h-11 items-center gap-1 self-start rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    href={fact.link.href}
                  >
                    {fact.link.label} <ArrowRight aria-hidden className="size-4" />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** The Needs review case on paper, with the note the receipt page would show for it. */
function PaperReceipt() {
  const receipt = checkedReceipt;
  return (
    // The shadow sits on a wrapper: the torn-edge mask would clip it.
    <div className="drop-shadow-xl">
      <figure className="paper-torn rounded-t-sm bg-paper px-6 pt-6 pb-9 font-mono text-sm leading-7 text-paper-ink sm:px-7">
        <div aria-hidden>
          <div className="flex items-center justify-between gap-3">
            <span className="font-bold tracking-wide uppercase">{receipt.merchant}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-paper-warning/10 px-2.5 py-0.5 font-sans text-xs font-medium text-paper-warning">
              <TriangleAlert className="size-3.5" /> Needs review
            </span>
          </div>
          <div className="my-3 border-t border-dashed border-paper-rule" />
          {receipt.lines.map((line) => (
            <div className="flex justify-between gap-3" key={line.name}>
              <span className="truncate">{line.name}</span>
              <span className="shrink-0 tabular-nums">
                {line.quantity} x {line.unitPrice} = {line.price}
              </span>
            </div>
          ))}
          <div className="my-3 border-t border-dashed border-paper-rule" />
          <div className="-mx-1.5 flex justify-between rounded-sm bg-paper-warning/10 px-1.5 font-semibold outline-1 outline-paper-warning outline-dashed">
            <span>TOTAL</span>
            <span className="tabular-nums">{receipt.total}</span>
          </div>
        </div>
        <figcaption className="mt-4 flex gap-2 font-sans text-sm leading-6 text-paper-warning">
          <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />
          <span>
            <span className="sr-only">
              Example receipt from {receipt.merchant} in Needs review.{" "}
            </span>
            <span className="font-medium">{receipt.headline}.</span> {receipt.checks.join(" ")}
          </span>
        </figcaption>
      </figure>
    </div>
  );
}
