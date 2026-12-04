"use client";

import type { OcrLine, PageResult } from "@receipt-ocr/ocr-local";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";
import { Badge } from "@receipt-ocr/ui/components/badge";
import { Button } from "@receipt-ocr/ui/components/button";
import { Field, FieldError, FieldLabel } from "@receipt-ocr/ui/components/field";
import { Input } from "@receipt-ocr/ui/components/input";
import { Switch } from "@receipt-ocr/ui/components/switch";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Check, ChevronDown, Copy, Download, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { receiptCsv, receiptCsvFilename, type CsvFields } from "@/lib/receipt-to-csv/csv";
import type { FieldGuess, Guesses } from "@/lib/receipt-to-csv/guess";
import {
  amountError,
  copyText,
  dateError,
  dateNote,
  initialFields,
  isLowConfidence,
  isUnsure,
  shownLineCount,
  SIGN_UP_HREF,
  sourceOf,
  timingLine,
} from "@/lib/receipt-to-csv/view";
import type { Photo } from "./tool";

const COPIED_MS = 2_000;

type Props = {
  photo: Photo;
  result: PageResult;
  guesses: Guesses;
  readMs: number;
  /** A line under the heading, such as "one photo at a time". */
  notice: ReactNode;
  onReadAnother: () => void;
  onChoose: () => void;
};

export function ReceiptResult({
  photo,
  result,
  guesses,
  readMs,
  notice,
  onReadAnother,
  onChoose,
}: Props) {
  const { lines } = result;
  const [fields, setFields] = useState<CsvFields>(() => initialFields(guesses));
  const [highlight, setHighlight] = useState<number[]>([]);
  const [expanded, setExpanded] = useState(false);
  const low = isLowConfidence(result);

  /**
   * A source was chosen: light its boxes and its lines in the text list, and bring the line into
   * view. The photo opens on a phone too, so its box isn't clipped.
   */
  function reveal(indexes: number[]) {
    setHighlight(indexes);
    setExpanded(true);
    requestAnimationFrame(() => {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document
        .getElementById(`rtc-line-${indexes[0]}`)
        ?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2
            className="text-lg font-semibold tracking-tight outline-none"
            data-stage-title
            tabIndex={-1}
          >
            Your receipt
          </h2>
          <p className="font-mono text-xs text-muted-foreground">{timingLine(readMs)}</p>
        </div>
        {/* The sample's banner offers "Choose a photo"; a second, near-identical action confuses. */}
        {!photo.sample && (
          <Button onClick={onReadAnother} size="sm" variant="outline">
            Read another
          </Button>
        )}
      </div>

      {notice}

      {photo.sample && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-wash-subtle px-3 py-2 text-sm">
          <p>This is a sample we made. Try your own receipt next.</p>
          <Button onClick={onChoose} size="sm" variant="outline">
            Choose a photo
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:gap-6">
        <PhotoPanel
          expanded={expanded}
          highlight={highlight}
          onExpandedChange={setExpanded}
          photo={photo}
          result={result}
        />

        <div className="flex min-w-0 flex-col gap-5">
          {low && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden />
              <AlertTitle>Parts of this photo were hard to read</AlertTitle>
              <AlertDescription>
                <p>
                  Some lines may be missing or wrong. Check the fields against the photo, or try a
                  sharper, brighter photo.
                </p>
                <Button className="mt-1" onClick={onChoose} size="sm" variant="outline">
                  Try another photo
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <GuessFields
            fields={fields}
            guesses={guesses}
            lines={lines}
            onChange={setFields}
            onHighlight={setHighlight}
            onReveal={reveal}
          />

          <Actions fields={fields} lines={lines} />

          <TextLines highlight={highlight} lines={lines} />
        </div>

        <AccountCard className="lg:col-span-2" />
      </div>
    </div>
  );
}

function PhotoPanel({
  photo,
  result,
  highlight,
  expanded,
  onExpandedChange,
}: {
  photo: Photo;
  result: PageResult;
  highlight: readonly number[];
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const [boxes, setBoxes] = useState(true);
  const { width, height } = result.page;

  return (
    <div className="flex min-w-0 flex-col gap-2 lg:sticky lg:top-24">
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 self-start text-sm">
        <Switch checked={boxes} onCheckedChange={setBoxes} />
        Show boxes
      </label>
      <div
        className={cn(
          "relative flex justify-center overflow-hidden rounded-lg bg-muted p-2 ring-1 ring-border",
          !expanded && "max-lg:max-h-60",
        )}
        id="rtc-photo"
      >
        <div className="relative h-fit w-fit max-w-full">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL; next/image can't load it */}
          <img
            alt={photo.alt}
            className="block h-auto w-auto max-w-full lg:max-h-[calc(100vh-12rem)]"
            src={photo.url}
          />
          {boxes && (
            <svg
              aria-hidden
              className="absolute inset-0 size-full"
              preserveAspectRatio="none"
              viewBox={`0 0 ${width} ${height}`}
            >
              {result.lines.map((line, index) => (
                <LineBox highlighted={highlight.includes(index)} key={index} line={line} />
              ))}
            </svg>
          )}
        </div>
        {!expanded && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-muted to-transparent lg:hidden"
          />
        )}
      </div>
      <Button
        aria-controls="rtc-photo"
        aria-expanded={expanded}
        className="self-center lg:hidden"
        onClick={() => onExpandedChange(!expanded)}
        size="sm"
        variant="ghost"
      >
        {expanded ? "Show less of the photo" : "Show full photo"}
        <ChevronDown aria-hidden className={cn("transition-transform", expanded && "rotate-180")} />
      </Button>
    </div>
  );
}

function LineBox({ line, highlighted }: { line: OcrLine; highlighted: boolean }) {
  const points = line.box.map((p) => `${p.x},${p.y}`).join(" ");
  const unsure = isUnsure(line);
  return (
    <g>
      {/* The halo keeps the box visible on any photo, light or dark. */}
      <polygon
        className="fill-none stroke-background/55 light:stroke-background/70"
        points={points}
        strokeWidth={highlighted ? 5 : 4}
        vectorEffect="non-scaling-stroke"
      />
      <polygon
        className={cn(
          "motion-safe:transition-[stroke-width,fill] motion-safe:duration-100",
          unsure ? "stroke-warning" : "stroke-primary",
          highlighted ? "fill-primary/20" : "fill-primary/8",
        )}
        points={points}
        strokeDasharray={unsure ? "4 3" : undefined}
        strokeWidth={highlighted ? 2.5 : 1.5}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}

type FieldKey = "merchant" | "date" | "total" | "tax";

function GuessFields({
  fields,
  guesses,
  lines,
  onChange,
  onHighlight,
  onReveal,
}: {
  fields: CsvFields;
  guesses: Guesses;
  lines: readonly OcrLine[];
  onChange: (fields: CsvFields) => void;
  onHighlight: (indexes: number[]) => void;
  onReveal: (indexes: number[]) => void;
}) {
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string | null>>>({});
  const symbol = guesses.currency?.symbol ?? null;

  const validate = (key: FieldKey, value: string) => {
    const error =
      key === "date"
        ? dateError(value, new Date())
        : key === "total" || key === "tax"
          ? amountError(value)
          : null;
    setErrors((all) => ({ ...all, [key]: error }));
  };

  const field = (key: FieldKey, label: string, guess: FieldGuess<unknown> | null) => (
    <GuessField
      error={errors[key] ?? null}
      guess={guess}
      id={`rtc-${key}`}
      kind={key === "total" || key === "tax" ? "amount" : key === "date" ? "date" : "text"}
      label={label}
      lines={lines}
      note={key === "date" ? dateNote(guesses.date, fields.date) : null}
      onBlur={() => validate(key, fields[key])}
      onChange={(value) => {
        onChange({ ...fields, [key]: value });
        if (errors[key]) validate(key, value);
      }}
      onHighlight={onHighlight}
      onReveal={onReveal}
      symbol={key === "total" || key === "tax" ? symbol : null}
      value={fields[key]}
    />
  );

  return (
    <fieldset aria-labelledby="rtc-guess-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="flex items-center gap-2" id="rtc-guess-title">
          <span className="text-base font-semibold tracking-tight">Best guess</span>
          <Badge variant="outline">Not checked</Badge>
        </h3>
        <p className="text-sm text-muted-foreground">
          Picked from the text by simple rules. Check them before you use them.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {field("merchant", "Merchant", guesses.merchant)}
        {field("date", "Date", guesses.date)}
        {field("total", "Total", guesses.total)}
        {field("tax", "Tax", guesses.tax)}
      </div>
    </fieldset>
  );
}

function GuessField({
  id,
  label,
  kind,
  value,
  guess,
  lines,
  symbol,
  note,
  error,
  onChange,
  onBlur,
  onHighlight,
  onReveal,
}: {
  id: string;
  label: string;
  kind: "text" | "date" | "amount";
  value: string;
  guess: FieldGuess<unknown> | null;
  lines: readonly OcrLine[];
  symbol: string | null;
  note: ReturnType<typeof dateNote>;
  error: string | null;
  onChange: (value: string) => void;
  onBlur: () => void;
  onHighlight: (indexes: number[]) => void;
  onReveal: (indexes: number[]) => void;
}) {
  const source = sourceOf(guess, lines);
  const describedBy = [`${id}-source`, note && `${id}-note`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <Field className="min-w-0" data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>
        {label}
        {symbol && <span className="sr-only"> ({symbol})</span>}
      </FieldLabel>
      <div className="relative">
        {symbol && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm text-muted-foreground"
          >
            {symbol}
          </span>
        )}
        <Input
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          className={cn(
            kind !== "text" && "font-mono",
            kind === "amount" && "text-right tabular-nums",
            symbol && "pl-10",
          )}
          id={id}
          inputMode={kind === "amount" ? "decimal" : undefined}
          onBlur={onBlur}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
          value={value}
        />
      </div>
      {note && (
        <div className="flex flex-col items-start gap-0.5">
          <p className="text-xs text-warning" id={`${id}-note`}>
            {note.text}
          </p>
          <Button
            className="-ml-2.5 px-2.5 text-xs"
            onClick={() => onChange(note.other)}
            size="sm"
            variant="ghost"
          >
            {note.button}
          </Button>
        </div>
      )}
      {source ? (
        <button
          className="inline-flex min-h-11 w-full min-w-0 items-center rounded-sm text-left text-xs text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-6"
          id={`${id}-source`}
          onBlur={() => onHighlight([])}
          onClick={() => onReveal(source.indexes)}
          onFocus={() => onHighlight(source.indexes)}
          onMouseEnter={() => onHighlight(source.indexes)}
          onMouseLeave={() => onHighlight([])}
          type="button"
        >
          <span className="truncate">
            {source.label}: {source.text}
          </span>
        </button>
      ) : (
        <p className="text-xs text-muted-foreground" id={`${id}-source`}>
          Not found. Type it in if you need it.
        </p>
      )}
      <FieldError className="text-xs" id={`${id}-error`}>
        {error}
      </FieldError>
    </Field>
  );
}

function Actions({ fields, lines }: { fields: CsvFields; lines: readonly OcrLine[] }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const fallback = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function download() {
    const blob = new Blob([receiptCsv(fields)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = receiptCsvFilename(fields.merchant);
    document.body.append(link);
    link.click();
    link.remove();
    // Revoked on the next task: Safari reads the URL after click() returns.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText(lines));
      setCopyFailed(false);
      setCopied(true);
    } catch {
      setCopyFailed(true);
    }
  }

  // The fallback box holds exactly what "Copy text" would have copied, selected for the visitor.
  useEffect(() => {
    if (copyFailed) fallback.current?.select();
  }, [copyFailed]);

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button className="max-[340px]:px-3 max-[340px]:[&_svg]:hidden" onClick={download}>
          <Download aria-hidden />
          Download CSV
        </Button>
        <Button
          className="max-[340px]:px-3 max-[340px]:[&_svg]:hidden"
          onClick={() => void copy()}
          variant="outline"
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copied" : "Copy text"}
        </Button>
      </div>
      <p aria-live="polite" className="text-sm" role="status">
        {copied && <span className="sr-only">Text copied</span>}
        {copyFailed && (
          <span className="text-muted-foreground">
            Couldn&apos;t copy. The text is selected below; copy it yourself.
          </span>
        )}
      </p>
      {copyFailed && (
        <textarea
          aria-label="Text read from the receipt, to copy"
          className="h-32 w-full resize-y rounded-md border border-input bg-transparent p-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          readOnly
          ref={fallback}
          value={copyText(lines)}
        />
      )}
    </div>
  );
}

function TextLines({
  lines,
  highlight,
}: {
  lines: readonly OcrLine[];
  highlight: readonly number[];
}) {
  const [showAll, setShowAll] = useState(false);
  // A source line past the first 40 is listed, so its button has a line to scroll to.
  const shown = shownLineCount(
    lines.length,
    showAll || highlight.some((i) => i >= shownLineCount(lines.length, false)),
  );
  const anyUnsure = lines.some(isUnsure);
  return (
    <section
      aria-labelledby="rtc-text-title"
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-base font-semibold tracking-tight" id="rtc-text-title">
          Text
        </h3>
        <p className="font-mono text-xs text-muted-foreground">
          {lines.length} {lines.length === 1 ? "line" : "lines"}
        </p>
      </div>
      <ol
        aria-label="Text read from the receipt"
        className="flex flex-col font-mono text-sm"
        id="rtc-lines"
      >
        {lines.slice(0, shown).map((line, index) => {
          const unsure = isUnsure(line);
          return (
            <li
              className={cn(
                "grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2 rounded-sm px-1 py-1 motion-safe:transition-colors",
                highlight.includes(index) && "bg-primary/10",
              )}
              id={`rtc-line-${index}`}
              key={index}
            >
              <span
                aria-hidden
                className="select-none text-right tabular-nums text-muted-foreground"
              >
                {index + 1}
              </span>
              <span
                className={cn(
                  "break-words",
                  unsure &&
                    "underline decoration-warning decoration-dotted decoration-2 underline-offset-4",
                )}
              >
                {line.text}
                {unsure && <span className="sr-only">, unsure</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {shown < lines.length && (
        <Button className="self-start" onClick={() => setShowAll(true)} size="sm" variant="outline">
          Show all {lines.length} lines
        </Button>
      )}
      {anyUnsure && (
        <p className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <svg aria-hidden className="h-2 w-5" viewBox="0 0 20 8">
            <line
              className="stroke-warning"
              strokeDasharray="4 3"
              strokeWidth="2"
              x1="0"
              x2="20"
              y1="4"
              y2="4"
            />
          </svg>
          Unsure: check against the photo
        </p>
      )}
    </section>
  );
}

function AccountCard({ className }: { className?: string }) {
  return (
    <section
      aria-labelledby="rtc-account-title"
      className={cn(
        "flex flex-col gap-4 rounded-lg border border-primary/20 bg-primary/5 p-4 sm:p-5 md:flex-row md:items-center md:justify-between md:gap-6",
        className,
      )}
    >
      <div className="flex flex-col gap-1.5">
        <h3 className="text-base font-semibold tracking-tight" id="rtc-account-title">
          Want every field and line item?
        </h3>
        <p className="text-sm text-muted-foreground">
          A free account reads every field and line item with AI, checks that the numbers add up and
          keeps a searchable history.
        </p>
        <p className="text-xs text-muted-foreground">
          AI reading sends the photo to our servers. This page never does.
        </p>
      </div>
      <Button asChild className="shrink-0 self-start md:self-center">
        <Link href={SIGN_UP_HREF} prefetch={false}>
          Start free
        </Link>
      </Button>
    </section>
  );
}
