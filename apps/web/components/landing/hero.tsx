import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { ArrowDown, ArrowRight, Check } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { row } from "@/lib/csv-cells";
import { heroCsvColumns, heroCsvRows, heroReceipt } from "@/lib/landing-examples";
import { RECEIPT_TO_CSV_PATH } from "@/lib/receipt-to-csv/enabled";

const order = (index: number) => ({ "--row": index }) as CSSProperties;

const fields: Array<[label: string, value: string]> = [
  ["Merchant", heroReceipt.merchant],
  ["Date", heroReceipt.date],
  ["Currency", heroReceipt.currency],
  ["Tax", heroReceipt.tax],
  ["Tip", heroReceipt.tip],
];

// Each mark starts a little outside its corner and closes in (see .hero-corner).
const corners = [
  "left-1 top-1 border-r-0 border-b-0 [--snap-x:-8px] [--snap-y:-8px]",
  "right-1 top-1 border-l-0 border-b-0 [--snap-x:8px] [--snap-y:-8px]",
  "bottom-1 left-1 border-r-0 border-t-0 [--snap-x:-8px] [--snap-y:8px]",
  "bottom-1 right-1 border-l-0 border-t-0 [--snap-x:8px] [--snap-y:8px]",
];

export function Hero({ tryIt }: { tryIt: boolean }) {
  const wide = "w-full sm:w-auto";
  return (
    <section id="hero" className="relative px-5 pt-24 pb-16 sm:pt-32 sm:pb-24 lg:pt-36">
      <div aria-hidden className="grid-mask-right pointer-events-none absolute inset-0 opacity-40">
        <div className="receipt-grid absolute -inset-1" />
      </div>
      <div
        aria-hidden
        className="hero-glow pointer-events-none absolute top-16 right-0 size-[40rem] max-lg:hidden xl:right-[6%]"
      />

      <div className="relative mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[minmax(0,1fr)_33rem] lg:gap-14">
        <div>
          <p className="font-mono text-xs tracking-[0.18em] text-primary uppercase">
            Receipt photo <span aria-hidden>→</span>
            <span className="sr-only">to</span> CSV
          </p>
          <h1 className="mt-4 text-[2.625rem] leading-[1.02] font-bold tracking-tight sm:text-6xl lg:text-[3.25rem] xl:text-[4rem]">
            <span className="block">Receipts in.</span>{" "}
            <span className="block text-primary">Spreadsheet out.</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-[1.65] text-pretty text-foreground/80 sm:text-lg">
            Take a photo or upload a PDF. ReceiptOCR reads the merchant, date, line items, tax and
            total, checks that the numbers add up, and exports it all to CSV.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link className={cn(buttonVariants({ size: "lg" }), wide)} href="/sign-up">
              Start free <ArrowRight aria-hidden className="size-4" />
            </Link>
            {tryIt ? (
              <Link
                className={cn(buttonVariants({ variant: "outline", size: "lg" }), wide)}
                href={RECEIPT_TO_CSV_PATH}
              >
                Try it without an account
              </Link>
            ) : (
              <a
                className={cn(buttonVariants({ variant: "outline", size: "lg" }), wide)}
                href="#how"
              >
                See how it works
              </a>
            )}
          </div>
          <p className="mt-5 font-mono text-xs text-muted-foreground">
            <span className="text-foreground">Free plan</span> · No card needed · Photos and PDFs
          </p>
        </div>

        <HeroExample />
      </div>
    </section>
  );
}

/** A synthetic receipt photo, the fields read from it and its CSV rows. Not real data, so read as one caption. */
function HeroExample() {
  return (
    <figure className="w-full max-w-[33rem] max-sm:mx-auto">
      <figcaption className="sr-only">
        Example: a receipt photo, found and cropped by the camera, and the data read from it.
      </figcaption>
      <div
        aria-hidden
        className="grid gap-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,18rem)] sm:justify-between sm:gap-y-5"
      >
        <div className="flex items-center gap-4 sm:block sm:pt-14">
          <div className="relative w-28 shrink-0 -rotate-3 rounded-md bg-paper-rule p-1.5 shadow-lg shadow-black/40 light:shadow-float sm:w-full sm:-rotate-4 sm:p-3">
            <Image
              alt=""
              className="block h-auto w-full rounded-xs"
              height={heroReceipt.photo.height}
              loading="eager"
              sizes="(min-width: 640px) 216px, 100px"
              src={heroReceipt.photo.src}
              width={heroReceipt.photo.width}
            />
            {corners.map((corner) => (
              <span
                className={cn(
                  "hero-corner absolute size-3 border-2 border-primary sm:size-5 sm:border-[3px]",
                  corner,
                )}
                key={corner}
              />
            ))}
          </div>
          <div className="min-w-0 sm:mt-6 sm:pl-3">
            <span className="inline-flex rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 font-mono text-2xs whitespace-nowrap text-primary">
              Edges found · cropped
            </span>
            <p className="mt-2 text-sm leading-5 text-muted-foreground sm:hidden">
              Point your camera. The receipt is found and cropped for you.
            </p>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-hairline bg-card shadow-2xl shadow-black/50 light:shadow-float">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <p className="text-sm font-medium">Extracted data</p>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 font-mono text-2xs text-primary">
              <Check className="size-3" /> Totals match
            </span>
          </div>
          <dl className="flex flex-col gap-2 px-4 py-3 font-mono text-sm">
            {fields.map(([label, value], index) => (
              <div
                className="hero-row flex items-baseline justify-between gap-4"
                key={label}
                style={order(index)}
              >
                <dt className="text-2xs tracking-[0.12em] text-muted-foreground uppercase">
                  {label}
                </dt>
                <dd className="truncate tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <ul className="hidden flex-col gap-1.5 border-t border-dashed border-border px-4 py-3 font-mono text-xs sm:flex">
            {heroReceipt.lines.map((line, index) => (
              <li
                className="hero-row flex items-baseline gap-3"
                key={line.name}
                style={order(fields.length + index)}
              >
                <span className="truncate">{line.name}</span>
                <span className="ml-auto text-muted-foreground">{line.quantity}</span>
                <span className="w-14 text-right tabular-nums">{line.price}</span>
              </li>
            ))}
          </ul>
          <div
            className="hero-row flex items-baseline justify-between border-t border-border px-4 py-3 font-mono font-semibold"
            style={order(fields.length + heroReceipt.lines.length)}
          >
            <span>Total</span>
            <span className="text-primary tabular-nums">{heroReceipt.total}</span>
          </div>
        </div>

        <div
          className="hero-row min-w-0 rounded-xl border border-border bg-secondary px-4 py-3 font-mono text-2xs leading-6 shadow-lg shadow-black/40 light:shadow-float sm:col-span-2 sm:ml-6"
          style={order(fields.length + heroReceipt.lines.length + 1)}
        >
          <div className="flex justify-between text-muted-foreground">
            <span>receipts.csv</span>
            <span className="inline-flex items-center gap-1">
              Export <ArrowDown className="size-3" />
            </span>
          </div>
          <p className="truncate text-muted-foreground">{heroCsvColumns.join(",")}</p>
          {heroCsvRows.map((cells) => (
            <p className="truncate" key={cells[0]}>
              {row(cells)}
            </p>
          ))}
        </div>
      </div>
    </figure>
  );
}
