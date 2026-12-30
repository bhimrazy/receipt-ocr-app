import { cn } from "@receipt-ocr/ui/lib/utils";
import {
  ArrowDown,
  ArrowRight,
  Braces,
  Camera,
  Check,
  Crop,
  ListChecks,
  ScanText,
  Sheet,
  TriangleAlert,
} from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";
import {
  benchResults,
  costBars,
  dollars,
  failureMap,
  fieldVsReceipt,
  percent,
  pipelineStrip,
  receiptAccuracy,
  receiptToRow,
  sampleSize,
  span,
} from "@/lib/content/guide-figures";
import type { GuideFigureBlock } from "@/lib/content/types";

// Each figure is drawn in HTML and inline SVG on theme tokens, and sits inside a role="img"
// whose label (`block.alt`) carries every number, so the drawing itself is never read out.
// Positions along a scale are percentages, so text keeps its size at any width.

const pct = (value: number, max: number) => `${(value / max) * 100}%`;
const eyebrow = "font-mono text-2xs uppercase tracking-[0.18em]";
const axisText = "font-mono text-2xs text-muted-foreground tabular-nums";

function Frame({
  block,
  caption,
  wide,
  children,
}: {
  block: GuideFigureBlock;
  caption: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <figure data-figure={block.figure}>
      <div
        className={cn(
          "relative overflow-hidden rounded-xl border border-border bg-card",
          wide ? "p-4 sm:p-6" : "p-4 sm:p-6",
        )}
      >
        {wide ? (
          <>
            <div aria-hidden className="grid-mask pointer-events-none absolute inset-0 opacity-50">
              <div className="receipt-grid absolute -inset-1" />
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute -top-32 left-1/2 h-64 w-[40rem] max-w-full -translate-x-1/2 rounded-full bg-primary/10 blur-3xl"
            />
          </>
        ) : null}
        <p
          className={cn(
            "relative font-semibold text-balance",
            wide ? "text-base leading-6 md:text-lg" : "text-sm leading-5 md:text-base md:leading-6",
          )}
        >
          {block.title}
        </p>
        <div aria-label={block.alt} className="relative mt-5 md:mt-6" role="img">
          {children}
        </div>
      </div>
      <figcaption className="mt-3 max-w-[680px] text-sm leading-5 text-muted-foreground">
        {caption}
      </figcaption>
    </figure>
  );
}

/* 1. The example receipt from photo to spreadsheet row. */

function Stage({
  name,
  step,
  first,
  children,
}: {
  name: string;
  step: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3 rounded-lg border border-border bg-background/80 p-3.5 lg:row-start-2 lg:p-3 xl:p-3.5 lg:flex lg:flex-col lg:items-stretch lg:gap-0">
      {first ? null : (
        <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-primary lg:top-1/2 lg:-left-5 lg:translate-x-0 lg:-translate-y-1/2">
          <ArrowDown className="size-4 lg:hidden" />
          <ArrowRight className="hidden size-4 lg:block" />
        </span>
      )}
      <p className="flex flex-col self-start lg:self-auto">
        <span className="text-sm leading-5 font-semibold">{name}</span>
        <span className="font-mono text-2xs text-muted-foreground">{step}</span>
      </p>
      <div className="flex flex-col justify-center lg:mt-3 lg:flex-1">{children}</div>
    </div>
  );
}

function ReceiptToRow() {
  const { photo, lines, fields, checks, row } = receiptToRow;
  const corner = "absolute size-3 border-primary";
  return (
    <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr_1fr_1fr_1fr] lg:gap-x-6 lg:gap-y-2">
      <Stage first name="Photo" step="steps 1-2">
        <div className="relative my-2 ml-2 w-32 max-w-full lg:mx-1.5 lg:w-auto">
          <Image
            alt=""
            className="h-auto w-full -rotate-2 rounded-sm shadow-float ring-1 ring-border"
            height={photo.height}
            sizes="160px"
            src={photo.src}
            width={photo.width}
          />
          {/* The crop the prep step finds. */}
          <span className={cn(corner, "-top-1.5 -left-1.5 border-t-2 border-l-2")} />
          <span className={cn(corner, "-top-1.5 -right-1.5 border-t-2 border-r-2")} />
          <span className={cn(corner, "-bottom-1.5 -left-1.5 border-b-2 border-l-2")} />
          <span className={cn(corner, "-right-1.5 -bottom-1.5 border-r-2 border-b-2")} />
        </div>
      </Stage>

      <Stage name="Text" step="step 3">
        <div className="relative overflow-hidden font-mono text-2xs leading-4">
          {lines.map(([start, end]) => (
            <p
              className={cn(
                "flex justify-between gap-2",
                start === "TOTAL" && "font-semibold text-foreground",
              )}
              key={start}
            >
              <span className="truncate">{start}</span>
              {end ? <span className="shrink-0 tabular-nums">{end}</span> : null}
            </p>
          ))}
          <span className="guide-scan pointer-events-none absolute inset-x-0 top-0 h-4 border-b border-primary/60 bg-linear-to-b from-transparent to-primary/15" />
        </div>
      </Stage>

      <div className="flex items-center gap-3 lg:col-span-3 lg:col-start-3 lg:row-start-1 lg:flex-col lg:gap-1.5">
        <span className="h-px flex-1 bg-warning/50 lg:hidden" />
        <span className="inline-flex items-center gap-1.5 text-xs leading-4 font-medium text-warning">
          <TriangleAlert className="size-3.5 shrink-0" />
          Most errors happen after the text is read
        </span>
        <span className="h-px flex-1 bg-warning/50 lg:hidden" />
        <span className="hidden h-2.5 w-full rounded-t-md border-x border-t border-dashed border-warning/70 lg:block" />
      </div>

      <Stage name="Fields" step="step 4">
        <dl className="flex flex-col gap-1.5 font-mono text-2xs">
          {fields.map((field) => (
            <div className="max-lg:flex max-lg:justify-between max-lg:gap-2" key={field.key}>
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                {field.key}
                {field.decided ? <span className="size-1.5 rounded-full bg-warning" /> : null}
              </dt>
              <dd className="truncate text-foreground tabular-nums">{field.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
          <span className="size-1.5 shrink-0 rounded-full bg-warning" />
          decided, not printed
        </p>
      </Stage>

      <Stage name="Checks" step="step 5">
        <ul className="flex flex-col gap-2 font-mono text-2xs">
          {checks.map((check) => (
            <li className="flex items-center gap-2 lg:gap-1.5 xl:gap-2" key={check}>
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                <Check className="size-3" strokeWidth={3} />
              </span>
              <span className="truncate tabular-nums">{check}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-2xs text-muted-foreground">All pass</p>
      </Stage>

      <Stage name="CSV row" step="step 6">
        <p className="font-mono text-2xs text-muted-foreground">receipts.csv</p>
        <div className="mt-1.5 overflow-hidden rounded-md border border-border font-mono text-2xs tabular-nums">
          <div className="grid grid-cols-[1.25rem_auto_1fr] lg:grid-cols-[auto_1fr]">
            {[
              { cells: row.columns, n: 1 },
              { cells: row.values, n: 2 },
            ].map(({ cells, n }) => (
              <div className="contents" key={n}>
                <span className="border-r border-b border-border bg-muted px-1 py-1 text-center text-muted-foreground last:border-b-0 lg:hidden">
                  {n}
                </span>
                {cells.map((cell) => (
                  <span
                    className={cn(
                      "border-border px-1.5 py-1 whitespace-nowrap not-last:border-r",
                      n === 1 ? "border-b bg-muted text-muted-foreground" : "text-foreground",
                    )}
                    key={cell}
                  >
                    {cell}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </Stage>
    </div>
  );
}

/* 2. The six steps as one strip, OCR in the middle. */

const STEP_ICONS = [Camera, Crop, ScanText, Braces, ListChecks, Sheet];

function PipelineStrip() {
  const { steps, ocrStep, errorsFrom } = pipelineStrip;
  const after = steps.length - errorsFrom + 1;
  return (
    <div className="-mx-1.5 grid grid-cols-6 sm:mx-0">
      <div
        className="mb-3 flex flex-col items-center gap-1.5 px-2"
        style={{ gridColumn: `${errorsFrom} / span ${after}` }}
      >
        <span className="inline-flex items-center gap-1.5 text-center text-xs leading-4 font-medium text-warning">
          <TriangleAlert className="size-3.5 shrink-0 max-sm:hidden" />
          Most errors happen here
        </span>
        <span className="h-2.5 w-full rounded-t-md border-x border-t border-dashed border-warning/70" />
      </div>
      <div className="relative col-span-6 grid grid-cols-6">
        <span className="absolute top-5 right-[8.33%] left-[8.33%] h-px bg-border" />
        {steps.map((name, index) => {
          const n = index + 1;
          const Icon = STEP_ICONS[index] ?? Camera;
          return (
            <div className="relative flex flex-col items-center px-0.5 text-center" key={name}>
              <span
                className={cn(
                  "flex size-10 items-center justify-center rounded-full border bg-card",
                  n === ocrStep && "border-primary bg-primary text-primary-foreground",
                  n >= errorsFrom && "border-warning/70 text-warning",
                  n < ocrStep && "border-border text-muted-foreground",
                )}
              >
                <Icon className="size-4" />
              </span>
              <span className="mt-2 font-mono text-2xs text-muted-foreground tabular-nums">
                {String(n).padStart(2, "0")}
              </span>
              <span className="text-2xs font-medium sm:text-sm sm:leading-5">{name}</span>
              {n === ocrStep ? (
                <span className="mt-1.5 rounded-full bg-primary/15 px-2 py-0.5 font-mono text-2xs text-primary">
                  OCR
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* 3. Field accuracy against receipts with every field right. */

function FieldVsReceipt() {
  const { perField, highlight, maxFields, marks } = fieldVsReceipt;
  const headline = receiptAccuracy(highlight, maxFields);
  const counts = Array.from({ length: maxFields }, (_, i) => i + 1);
  const x = (n: number) => ((n - 1) / (maxFields - 1)) * 100;
  return (
    <>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 sm:gap-x-8">
        <div>
          <p className={cn(eyebrow, "text-muted-foreground")}>Each field</p>
          <p className="mt-1.5 font-sans text-[2.75rem] leading-none font-semibold tracking-tighter text-muted-foreground tabular-nums sm:text-7xl">
            {percent(highlight * 100, 0)}
          </p>
        </div>
        <ArrowRight className="mb-1.5 size-6 text-muted-foreground sm:mb-3" />
        <div>
          <p className={cn(eyebrow, "text-primary")}>All {maxFields} fields</p>
          <p className="mt-1.5 font-sans text-[2.75rem] leading-none font-semibold tracking-tighter text-primary tabular-nums sm:text-7xl">
            {percent(headline)}
          </p>
        </div>
      </div>

      <div className="mt-8 flex">
        <div className="relative w-10 shrink-0">
          {[100, 50, 0].map((tick) => (
            <span
              className={cn(axisText, "absolute right-2 -translate-y-1/2")}
              key={tick}
              style={{ top: pct(100 - tick, 100) }}
            >
              {tick}%
            </span>
          ))}
        </div>
        <div className="relative mr-24 h-48 flex-1 sm:h-56">
          {[100, 75, 50, 25, 0].map((tick) => (
            <span
              className={cn(
                "absolute inset-x-0 h-px",
                tick === 0 ? "bg-muted-foreground/40" : "bg-border",
              )}
              key={tick}
              style={{ top: pct(100 - tick, 100) }}
            />
          ))}
          <svg
            className="absolute inset-0 size-full overflow-visible"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            {perField.map((p) => (
              <polyline
                className={p === highlight ? "stroke-primary" : "stroke-muted-foreground/70"}
                fill="none"
                key={p}
                points={counts.map((n) => `${x(n)},${100 - receiptAccuracy(p, n)}`).join(" ")}
                strokeDasharray={p === Math.min(...perField) ? "5 4" : undefined}
                strokeLinejoin="round"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {perField.flatMap((p) =>
            marks.map((n) => (
              <span
                className={cn(
                  "absolute size-2 -translate-1/2 rounded-full ring-2 ring-card",
                  p === highlight ? "bg-primary" : "bg-muted-foreground",
                )}
                key={`${p}-${n}`}
                style={{ left: pct(x(n), 100), top: pct(100 - receiptAccuracy(p, n), 100) }}
              />
            )),
          )}
          {perField.map((p) => (
            <span
              className={cn(
                "absolute left-full ml-2.5 -translate-y-1/2 font-mono text-2xs whitespace-nowrap tabular-nums",
                p === highlight ? "font-semibold text-foreground" : "text-muted-foreground",
              )}
              key={p}
              style={{ top: pct(100 - receiptAccuracy(p, maxFields), 100) }}
            >
              {percent(p * 100, 0)} → {percent(receiptAccuracy(p, maxFields))}
            </span>
          ))}
          {[1, ...marks].map((n) => (
            <span
              className={cn(axisText, "absolute top-full mt-1.5 -translate-x-1/2")}
              key={n}
              style={{ left: pct(x(n), 100) }}
            >
              {n}
            </span>
          ))}
        </div>
      </div>
      <p className="mt-7 ml-10 text-xs text-muted-foreground">Fields on the receipt</p>
    </>
  );
}

/* 4. receipt-bench: two measures, the eight vision models as a range. */

function RangeBar({
  values,
  max,
  tone,
}: {
  values: readonly number[];
  max: number;
  tone: "primary" | "warning";
}) {
  const [low = 0, high] = values;
  const solid = tone === "primary" ? "bg-primary" : "bg-warning";
  const faint = tone === "primary" ? "bg-primary/35" : "bg-warning/35";
  return (
    <div className="relative h-2.5">
      <span
        className={cn("absolute inset-y-0 left-0 rounded-r-[4px]", solid, low === 0 && "w-0.5")}
        style={low === 0 ? undefined : { width: pct(low, max) }}
      />
      {high === undefined ? null : (
        <span
          className={cn("absolute inset-y-0 rounded-r-[4px]", faint)}
          style={{
            left: `calc(${pct(low, max)} + 2px)`,
            width: `calc(${pct(high - low, max)} - 2px)`,
          }}
        />
      )}
    </div>
  );
}

function BarPanel({
  title,
  note,
  icon,
  ticks,
  rows,
  tone,
}: {
  title: string;
  note: string;
  icon?: ReactNode;
  ticks: number[];
  rows: Array<{ label: string; values: readonly number[]; text: string }>;
  tone: "primary" | "warning";
}) {
  const max = ticks[ticks.length - 1] ?? 100;
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-sm leading-5 font-medium">
        {icon}
        {title}
      </p>
      <p className="mt-0.5 text-xs leading-4 text-muted-foreground">{note}</p>
      <div className="relative mt-4">
        {ticks.map((tick) => (
          <span
            className="absolute inset-y-0 w-px bg-border"
            key={tick}
            style={{ left: pct(tick, max) }}
          />
        ))}
        <div className="relative flex flex-col gap-4 pb-1">
          {rows.map((row) => (
            <div key={row.label}>
              <p className="mb-1.5 flex items-baseline justify-between gap-3 text-sm leading-5">
                <span className="min-w-0">{row.label}</span>
                <span className="shrink-0 font-mono text-xs tabular-nums">{row.text}</span>
              </p>
              <RangeBar max={max} tone={tone} values={row.values} />
            </div>
          ))}
        </div>
      </div>
      <div className="relative mt-2 h-4">
        {ticks.map((tick, index) => (
          <span
            className={cn(
              axisText,
              "absolute",
              index === 0
                ? ""
                : index === ticks.length - 1
                  ? "-translate-x-full"
                  : "-translate-x-1/2",
            )}
            key={tick}
            style={{ left: pct(tick, max) }}
          >
            {tone === "primary" ? `${tick}%` : tick}
          </span>
        ))}
      </div>
    </div>
  );
}

function BenchResults() {
  return (
    <div className="grid gap-8 sm:grid-cols-2 sm:gap-10">
      <BarPanel
        note="Share of 148 receipts"
        rows={benchResults.map((row) => ({
          label: row.label,
          values: row.correct,
          text: span(row.correct, (v) => percent(v)),
        }))}
        ticks={[0, 50, 100]}
        title="Line items and total all correct"
        tone="primary"
      />
      <BarPanel
        icon={<TriangleAlert className="size-3.5 shrink-0 text-warning" />}
        note="Receipts out of 148"
        rows={benchResults.map((row) => ({
          label: row.label,
          values: row.passedWrong,
          text: span(row.passedWrong, String),
        }))}
        ticks={[0, 10, 20, 30]}
        title="Wrong, but passed the totals check"
        tone="warning"
      />
    </div>
  );
}

/* 5. The same 64% on 11 receipts and on about 1,000. */

function SampleSize() {
  const { measured, small, large } = sampleSize;
  const rows = [
    {
      label: `${small.receipts} receipts`,
      low: small.low,
      high: small.high,
      ends: [percent(small.low), percent(small.high)],
    },
    {
      label: `About ${large.receipts.toLocaleString("en-US")} receipts`,
      low: measured - large.within,
      high: measured + large.within,
      ends: null,
    },
  ];
  return (
    <div className="flex flex-col gap-11 pt-5">
      {rows.map((row) => (
        <div className="sm:grid sm:grid-cols-[10rem_1fr] sm:items-center sm:gap-4" key={row.label}>
          <p className="text-sm leading-5 font-medium max-sm:mb-7">{row.label}</p>
          <div className="relative h-4">
            <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" />
            <span
              className="absolute inset-y-0 rounded-full border border-primary/60 bg-primary/20"
              style={{ left: pct(row.low, 100), width: pct(row.high - row.low, 100) }}
            />
            <span
              className="absolute top-1/2 size-3.5 -translate-1/2 rounded-full bg-primary ring-2 ring-card"
              style={{ left: pct(measured, 100) }}
            />
            <span
              className="absolute bottom-full mb-1.5 -translate-x-1/2 font-mono text-2xs font-semibold tabular-nums"
              style={{ left: pct(measured, 100) }}
            >
              {measured}%
            </span>
            {row.ends ? (
              row.ends.map((end, index) => (
                <span
                  className={cn(axisText, "absolute top-full mt-1.5 -translate-x-1/2")}
                  key={end}
                  style={{ left: pct(index === 0 ? row.low : row.high, 100) }}
                >
                  {end}
                </span>
              ))
            ) : (
              <span
                className="absolute top-1/2 ml-2.5 -translate-y-1/2 font-mono text-2xs whitespace-nowrap text-muted-foreground tabular-nums"
                style={{ left: pct(row.high, 100) }}
              >
                about ±{large.within} points
              </span>
            )}
          </div>
        </div>
      ))}
      <div className="sm:grid sm:grid-cols-[10rem_1fr] sm:gap-4">
        <span className="max-sm:hidden" />
        <div className="relative h-4 border-t border-muted-foreground/40">
          {[0, 25, 50, 75, 100].map((tick, index, all) => (
            <span
              className={cn(
                axisText,
                "absolute top-1.5",
                index === 0
                  ? ""
                  : index === all.length - 1
                    ? "-translate-x-full"
                    : "-translate-x-1/2",
              )}
              key={tick}
              style={{ left: pct(tick, 100) }}
            >
              {tick}%
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* 6. A drawn receipt with the five things that make it hard to read. */

function Badge({ n, x, y }: { n: number; x: number; y: number }) {
  return (
    <g>
      <circle className="fill-warning stroke-card" cx={x} cy={y} r="9" strokeWidth="2" />
      <text
        className="fill-warning-foreground font-mono font-semibold"
        dominantBaseline="central"
        fontSize="10"
        textAnchor="middle"
        x={x}
        y={y}
      >
        {n}
      </text>
    </g>
  );
}

function ReceiptDrawing() {
  const ink = "fill-foreground dark:fill-background";
  const bar = "fill-foreground/25 dark:fill-background/30";
  const rows = [
    ["SUBTOTAL", "Rp 141.000"],
    ["TAX", "Rp 14.100"],
    ["TOTAL", "Rp 155.100"],
    ["CASH", null],
    ["CHANGE", null],
  ] as const;
  // A torn bottom edge: 20 teeth from the right edge back to the left.
  const teeth = Array.from({ length: 20 }, (_, i) => {
    const x = 216 - i * 9.8;
    return `L${(x - 4.9).toFixed(1)},322 L${(x - 9.8).toFixed(1)},316`;
  }).join(" ");
  return (
    <svg className="mx-auto h-auto w-[200px] max-w-full sm:w-[236px]" viewBox="0 0 236 336">
      <path
        className="fill-card stroke-border dark:fill-foreground dark:stroke-foreground"
        d={`M20,8 H216 V316 ${teeth} Z`}
      />
      {/* 1: faded print at the top. */}
      <g className="opacity-30">
        <rect className={bar} height="7" rx="2" width="104" x="66" y="28" />
        <rect className={bar} height="4" rx="2" width="140" x="48" y="44" />
        <rect className={bar} height="4" rx="2" width="80" x="78" y="54" />
      </g>
      {/* 4: the date. */}
      <text className={cn(ink, "font-mono")} fontSize="11" textAnchor="middle" x="118" y="82">
        03/08/2026
      </text>
      <line
        className="stroke-foreground/30 dark:stroke-background/40"
        strokeDasharray="3 3"
        x1="32"
        x2="204"
        y1="96"
        y2="96"
      />
      {[110, 126, 142, 158].map((y, i) => (
        <g key={y}>
          <rect className={bar} height="4" rx="2" width={[64, 80, 56, 72][i]} x="32" y={y} />
          <rect className={bar} height="4" rx="2" width="34" x="170" y={y} />
        </g>
      ))}
      {/* 2: a fold across the item lines. */}
      <path
        className="fill-foreground/5 dark:fill-background/15"
        d="M20,140 L216,128 L216,140 L20,152 Z"
      />
      <line
        className="stroke-foreground/40 dark:stroke-background/50"
        strokeDasharray="4 3"
        x1="20"
        x2="216"
        y1="146"
        y2="134"
      />
      <line
        className="stroke-foreground/30 dark:stroke-background/40"
        strokeDasharray="3 3"
        x1="32"
        x2="204"
        y1="176"
        y2="176"
      />
      {/* 3: the block of totals; 5: the amount whose dot is a grouping mark. */}
      <rect
        className="fill-none stroke-warning"
        height="92"
        rx="4"
        strokeDasharray="4 3"
        width="184"
        x="26"
        y="184"
      />
      {rows.map(([label, amount], i) => {
        const y = 202 + i * 17;
        return (
          <g key={label}>
            <text
              className={cn(ink, "font-mono", label === "TOTAL" && "font-bold")}
              fontSize="10"
              x="34"
              y={y}
            >
              {label}
            </text>
            {amount ? (
              <text
                className={cn(ink, "font-mono", label === "TOTAL" && "font-bold")}
                fontSize="10"
                textAnchor="end"
                x="202"
                y={y}
              >
                {amount}
              </text>
            ) : (
              <rect className={bar} height="4" rx="2" width="44" x="158" y={y - 5} />
            )}
          </g>
        );
      })}
      <rect className={bar} height="4" rx="2" width="60" x="88" y="294" />
      <Badge n={1} x={216} y={44} />
      <Badge n={4} x={172} y={78} />
      <Badge n={2} x={216} y={134} />
      <Badge n={3} x={26} y={184} />
      <Badge n={5} x={216} y={236} />
    </svg>
  );
}

function FailureMap() {
  return (
    <div className="grid gap-8 sm:grid-cols-[236px_1fr] sm:items-center sm:gap-10">
      <ReceiptDrawing />
      <ol className="flex flex-col divide-y divide-border">
        {failureMap.map((item, index) => (
          <li className="flex gap-3 py-3 first:pt-0 last:pb-0" key={item.title}>
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-warning font-mono text-2xs font-semibold text-warning-foreground">
              {index + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm leading-5 font-semibold">{item.title}</p>
              <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{item.note}</p>
              {item.check ? (
                <p
                  className={cn(
                    "mt-1.5 font-mono text-2xs",
                    item.check === "No check fails" ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {item.check}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* 7. List price for 1,000 receipts. */

function CostBars() {
  const ticks = [0, 25, 50, 75, 100];
  const max = 100;
  return (
    <div>
      <div className="relative">
        {ticks.map((tick) => (
          <span
            className="absolute inset-y-0 w-px bg-border"
            key={tick}
            style={{ left: pct(tick, max) }}
          />
        ))}
        <div className="relative flex flex-col gap-4">
          {costBars.map((row) => (
            <div key={row.label}>
              <p className="mb-1.5 flex items-baseline justify-between gap-3 text-sm leading-5">
                <span className="min-w-0">{row.label}</span>
                <span className="shrink-0 font-mono text-xs tabular-nums">
                  {span(row.price, dollars)}
                </span>
              </p>
              <RangeBar max={max} tone="primary" values={row.price} />
            </div>
          ))}
        </div>
      </div>
      <div className="relative mt-2 h-4">
        {ticks.map((tick, index) => (
          <span
            className={cn(
              axisText,
              "absolute",
              index === 0
                ? ""
                : index === ticks.length - 1
                  ? "-translate-x-full"
                  : "-translate-x-1/2",
            )}
            key={tick}
            style={{ left: pct(tick, max) }}
          >
            {dollars(tick)}
          </span>
        ))}
      </div>
    </div>
  );
}

const FIGURES: Record<GuideFigureBlock["figure"], () => ReactNode> = {
  "receipt-to-row": ReceiptToRow,
  "pipeline-strip": PipelineStrip,
  "field-vs-receipt": FieldVsReceipt,
  "bench-results": BenchResults,
  "sample-size": SampleSize,
  "failure-map": FailureMap,
  "cost-bars": CostBars,
};

export function GuideFigure({ block, caption }: { block: GuideFigureBlock; caption: ReactNode }) {
  const Figure = FIGURES[block.figure];
  return (
    <Frame block={block} caption={caption} wide={block.figure === "receipt-to-row"}>
      <Figure />
    </Frame>
  );
}
