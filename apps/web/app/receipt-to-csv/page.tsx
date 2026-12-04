import { Button } from "@receipt-ocr/ui/components/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@receipt-ocr/ui/components/table";
import { ArrowRight, Plus, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReceiptToCsvBoundary, ReceiptToCsvTool } from "@/components/receipt-to-csv/tool";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { getPlanTable } from "@/lib/plan-limits";
import { scansLine } from "@/lib/plan-copy";
import { receiptToCsvEnabled, RECEIPT_TO_CSV_PATH } from "@/lib/receipt-to-csv/enabled";
import {
  compareRows,
  FAQS,
  MODEL_LICENSE_URL,
  MODEL_NOTICE_URL,
  ORT_LICENSE_URL,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  pageJsonLd,
} from "@/lib/receipt-to-csv/page-copy";
import { SIGN_UP_HREF } from "@/lib/receipt-to-csv/view";
import { jsonLdScript, pageMetadata } from "@/lib/seo";
import { siteUrl } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  path: RECEIPT_TO_CSV_PATH,
});

// Prints the free plan's limits; an admin save also revalidates (revalidatePlanCopy).
export const revalidate = 3600;

const links = [
  { href: "#how", label: "Compare" },
  { href: "#privacy", label: "Privacy" },
  { href: "#faq", label: "FAQ" },
];

const linkClass =
  "font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The signed-out receipt-to-CSV page: everything is server-rendered except the reader, which runs
 * in the browser and never calls our API. A 404 unless `receiptToCsvEnabled`.
 */
export default async function ReceiptToCsvPage() {
  if (!receiptToCsvEnabled()) notFound();
  const { free } = await getPlanTable();
  const rows = compareRows(scansLine(free));
  const jsonLd = pageJsonLd(new URL(RECEIPT_TO_CSV_PATH, siteUrl).toString());

  return (
    <div className="min-h-screen overflow-x-clip bg-background text-foreground">
      <a
        className="sr-only rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus-visible:ring-2 focus-visible:ring-ring"
        href="#reader"
      >
        Skip to the reader
      </a>
      {jsonLd.map((data) => (
        <script
          dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
          key={String(data["@type"])}
          type="application/ld+json"
        />
      ))}
      <SiteHeader links={links} />

      <main>
        <section className="relative px-4 pt-24 pb-6 text-center sm:px-5 md:pt-32 md:pb-8">
          <div className="grid-mask pointer-events-none absolute inset-0 opacity-25">
            <div className="receipt-grid absolute -inset-1" />
          </div>
          <div className="relative mx-auto max-w-2xl animate-rise">
            <h1 className="text-balance text-3xl font-bold tracking-tight min-[360px]:text-4xl md:text-5xl">
              Receipt to CSV
            </h1>
            <p className="mx-auto mt-3 max-w-xl text-pretty text-base leading-7 text-foreground/80 md:mt-4 md:text-lg">
              Read a receipt photo on your device. Copy the text or download a CSV. No account, no
              upload.
            </p>
            <p className="mt-3 break-words font-mono text-2xs uppercase tracking-[0.18em] text-muted-foreground">
              Free · No account · Latin-script receipts
            </p>
          </div>
        </section>

        <section
          aria-label="Receipt reader"
          className="scroll-mt-20 px-4 pb-16 sm:px-5"
          id="reader"
        >
          <ReceiptToCsvBoundary>
            <ReceiptToCsvTool batchMax={free.batchMax} />
          </ReceiptToCsvBoundary>
        </section>

        <section
          aria-labelledby="how-title"
          className="scroll-mt-20 border-t border-border px-4 py-16 sm:px-5 md:py-20"
          id="how"
        >
          <div className="mx-auto max-w-3xl">
            <h2 className="text-2xl font-bold tracking-tight md:text-3xl" id="how-title">
              This free reader, or a free account
            </h2>
            <p className="mt-3 text-pretty text-muted-foreground">
              This page reads the text and guesses four fields. An account reads the whole receipt
              with AI.
            </p>

            <Table className="mt-8 max-md:hidden">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">
                    <span className="sr-only">Feature</span>
                  </TableHead>
                  <TableHead scope="col">Free reader (this page)</TableHead>
                  <TableHead scope="col">Free account</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.label}>
                    <TableHead className="align-top font-medium text-foreground" scope="row">
                      {row.label}
                    </TableHead>
                    <TableCell className="align-top whitespace-normal">{row.free}</TableCell>
                    <TableCell className="align-top whitespace-normal">{row.account}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {/* One block per row, so a row compares at a glance; both are free, so no price row. */}
            <dl className="mt-8 grid gap-3 md:hidden">
              {rows
                .filter((row) => row.label !== "Price")
                .map((row) => (
                  <div className="rounded-lg border border-border bg-card p-4" key={row.label}>
                    <dt className="font-mono text-2xs uppercase tracking-[0.14em] text-muted-foreground">
                      {row.label}
                    </dt>
                    <dd className="mt-2 grid gap-1 text-sm">
                      <p>
                        <span className="text-muted-foreground">This page: </span>
                        {row.free}
                      </p>
                      <p>
                        <span className="text-muted-foreground">Account: </span>
                        {row.account}
                      </p>
                    </dd>
                  </div>
                ))}
            </dl>

            <Button asChild className="mt-8" size="lg">
              <Link href={SIGN_UP_HREF} prefetch={false}>
                Start free <ArrowRight aria-hidden className="size-4" />
              </Link>
            </Button>
          </div>
        </section>

        <section
          aria-labelledby="privacy-title"
          className="scroll-mt-20 border-t border-border px-4 py-16 sm:px-5 md:py-20"
          id="privacy"
        >
          <div className="mx-auto max-w-3xl">
            <h2 className="text-2xl font-bold tracking-tight md:text-3xl" id="privacy-title">
              Your photo stays on this device
            </h2>
            <ul className="mt-6 flex flex-col gap-3 text-pretty text-muted-foreground">
              <li>
                The reader is a small text-recognition model that your browser downloads once and
                runs itself.
              </li>
              <li>
                Your photo, its text and the fields you edit stay in this tab. We don&apos;t upload,
                store or see them.
              </li>
              <li>
                Close the tab and they&apos;re gone. Your photo and its text are not saved on this
                device.
              </li>
              <li>
                We count page visits. Never the photo, its text or any amount.{" "}
                <Link className={linkClass} href="/cookies">
                  Cookie policy
                </Link>
              </li>
            </ul>
            <div className="mt-6 flex gap-3 rounded-lg border border-border bg-card p-4">
              <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              <div>
                <h3 className="font-semibold">Check it yourself</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Open your browser&apos;s developer tools, go to the Network tab and read a
                  receipt. No request carries your photo.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="faq-title"
          className="scroll-mt-20 border-t border-border px-4 py-16 sm:px-5 md:py-20"
          id="faq"
        >
          <div className="mx-auto max-w-3xl">
            <h2 className="text-2xl font-bold tracking-tight md:text-3xl" id="faq-title">
              Questions, answered
            </h2>
            {/* Native disclosure: no client JS, and every answer is in the HTML. */}
            <div className="mt-8 flex w-full flex-col divide-y divide-border rounded-xl border border-border">
              {FAQS.map((faq) => (
                <details className="group/faq px-4 sm:px-5" key={faq.q}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-4 text-left text-sm font-medium text-foreground outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {faq.q}
                    <Plus
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open/faq:rotate-45 group-open/faq:text-primary motion-reduce:transition-none"
                    />
                  </summary>
                  <p className="pb-5 text-sm leading-7 text-muted-foreground">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 pb-16 sm:px-5 md:pb-20">
          <div className="mx-auto flex max-w-3xl flex-col items-center gap-5 rounded-2xl border border-primary/20 bg-primary/6 px-6 py-10 text-center">
            <h2 className="text-balance text-2xl font-bold tracking-tight">
              Want every field and line item?
            </h2>
            <Button asChild size="lg">
              <Link href={SIGN_UP_HREF} prefetch={false}>
                Start free <ArrowRight aria-hidden className="size-4" />
              </Link>
            </Button>
          </div>
        </section>

        <section
          aria-labelledby="notices-title"
          className="border-t border-border px-4 py-8 sm:px-5"
          id="notices"
        >
          <div className="mx-auto max-w-3xl text-xs leading-6 text-muted-foreground">
            <p>
              Text recognition by SumoOCR tiny (Docsumo), based on PaddleOCR.{" "}
              <a className={linkClass} href={MODEL_LICENSE_URL}>
                Apache License 2.0
              </a>
              .{" "}
              <a className={linkClass} href={MODEL_NOTICE_URL}>
                Notices
              </a>
            </p>
            <h2 className="mt-4 font-medium text-foreground" id="notices-title">
              Third-party notices
            </h2>
            <ul className="mt-1 flex flex-col gap-1">
              <li>
                SumoOCR tiny 1.0.0, Copyright 2026 Docsumo, with models from PaddleOCR, Copyright
                PaddlePaddle Authors: Apache License 2.0 (
                <a className={linkClass} href={MODEL_LICENSE_URL}>
                  licence
                </a>
                ,{" "}
                <a className={linkClass} href={MODEL_NOTICE_URL}>
                  notice
                </a>
                ).
              </li>
              <li>
                ONNX Runtime Web 1.31.1, Copyright Microsoft Corporation: MIT License (
                <a className={linkClass} href={ORT_LICENSE_URL} rel="noopener" target="_blank">
                  licence<span className="sr-only"> (opens in a new tab)</span>
                </a>
                ).
              </li>
            </ul>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
