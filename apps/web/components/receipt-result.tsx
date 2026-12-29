import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/page-header";
import {
  EXTRACTION_FAILED_MESSAGE,
  FREE_FAILED_ROUNDS,
  MAX_EXTRACTION_ATTEMPTS,
  type ReceiptWithItems,
} from "@receipt-ocr/core";
import { Badge } from "@receipt-ocr/ui/components/badge";
import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";
import { Card } from "@receipt-ocr/ui/components/card";
import { Skeleton } from "@receipt-ocr/ui/components/skeleton";
import { cn } from "@receipt-ocr/ui/lib/utils";
import {
  ArrowLeft,
  CircleAlert,
  ExternalLink,
  Loader2,
  FileText,
  ReceiptText,
  TriangleAlert,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { formatLocalDateTime, formatReceiptMoney } from "@/lib/format";
import { checksFor, fieldMarks, fileNoun, totalsView } from "@/lib/receipt-checks";
import { onlyTheyCan } from "@/lib/receipt-permissions";
import { ReceiptDate } from "@/components/receipt-date";
import { InstallOfferCard } from "@/components/install-offer";
import { ProcessingPoller } from "@/components/processing-poller";
import {
  ReceiptActions,
  ReceiptEditingProvider,
  ReceiptWorkspace,
} from "@/components/receipt-actions";
import { receiptTitle } from "@/components/receipt-list";
import { ReceiptReviewProvider, ReviewStateBadge } from "@/components/receipt-review";
import { DuplicateBadge, StatusBadge, isInFlight } from "@/components/receipt-status";
import { RetryReceiptButton } from "@/components/retry-receipt-button";

const FAILED_FALLBACK = {
  photo: {
    cause: "The photo may be blurry, cropped or too dark.",
    upload: "upload a clearer photo.",
  },
  pdf: {
    cause: "The PDF may be a blurry scan or have no receipt in it.",
    upload: "upload a clearer copy.",
  },
};

/** Stored messages are written for someone who can retry; drop that advice for anyone who can't. */
const withoutRetryAdvice = (message: string) =>
  message.replace("Try again, or upload", "You can upload").replace(/ Try again\.$/, "");

/** A row to check: tinted, with a bar at its edge. */
const WARNING_ROW = "bg-warning/5 shadow-[inset_3px_0_0_var(--warning)]";

function NotFound() {
  return <span className="text-muted-foreground">Not found</span>;
}

/** What to check about a value, in the warning colour with an icon. */
function Mark({ children }: { children: React.ReactNode }) {
  return (
    <span className="mt-1 flex items-start gap-1 font-sans text-xs text-warning">
      <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      {children}
    </span>
  );
}

function Field({
  label,
  children,
  mono,
  mark,
}: {
  label: string;
  /** Nothing when the value wasn't found: the mark then stands in its place. */
  children: React.ReactNode;
  mono?: boolean;
  /** Why the value needs a check. */
  mark?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 text-sm break-words", mono && "font-mono tabular-nums")}>
        {children ?? (mark ? null : <NotFound />)}
        {mark ? <Mark>{mark}</Mark> : null}
      </dd>
    </div>
  );
}

export function ReceiptResult({
  receipt,
  canEdit,
  viewerName,
  groups,
  timeZone,
  shared,
}: {
  receipt: ReceiptWithItems;
  /** False for members viewing someone else's receipt: no edit, review or delete controls. */
  canEdit: boolean;
  /** Shown as the reviewer until the page refreshes after "Looks right". */
  viewerName: string;
  /** groups: the receipt's group chips and picker, shown under the title. */
  groups?: React.ReactNode;
  /** The viewer's IANA zone, for when it was added. */
  timeZone: string;
  /** More than one member: say who added it. */
  shared: boolean;
}) {
  const inFlight = isInFlight(receipt.status);
  const completed = receipt.status === "completed";
  const failed = receipt.status === "failed";
  const currency = receipt.currency;
  const title = receiptTitle(receipt);
  const money = (value: string | null) => formatReceiptMoney(value, currency);
  const triesLeft = Math.max(0, MAX_EXTRACTION_ATTEMPTS - receipt.attempts);
  const canRetry = failed && canEdit && triesLeft > 0;
  const added = [
    `Added ${formatLocalDateTime(receipt.createdAt, timeZone)}`,
    shared ? `by ${receipt.uploader?.name ?? "a former member"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const header = (
    <PageHeader className="sm:flex-col sm:items-stretch md:flex-row md:items-start">
      <PageHeaderContent>
        <PageHeaderTitle className={cn(title.isFile && "font-mono text-xl md:text-2xl")}>
          {title.text}
        </PageHeaderTitle>
        <PageHeaderDescription className="mt-2.5 flex max-w-none flex-wrap items-center gap-x-3 gap-y-2">
          {completed ? (
            <>
              <span>
                <ReceiptDate
                  calendar={receipt.receiptDateCalendar}
                  date={receipt.receiptDate}
                  fallback="No date found"
                />
              </span>
              {receipt.category ? <Badge variant="secondary">{receipt.category}</Badge> : null}
              <ReviewStateBadge />
              {receipt.reviewReasons.includes("possible_duplicate") ? <DuplicateBadge /> : null}
            </>
          ) : (
            <StatusBadge status={receipt.status} />
          )}
        </PageHeaderDescription>
        <p className="mt-2 text-xs text-muted-foreground">{added}</p>
        {groups ? <div className="mt-3">{groups}</div> : null}
      </PageHeaderContent>
      <ReceiptActions canEdit={canEdit} canRetry={canRetry} receipt={receipt} />
    </PageHeader>
  );

  const noun = fileNoun(receipt);
  const isPdf = noun === "PDF";
  const fallback = FAILED_FALLBACK[isPdf ? "pdf" : "photo"];

  const image = (
    <Card className="flex flex-col overflow-hidden lg:sticky lg:top-6">
      <div
        className={cn(
          "flex flex-1 items-center justify-center bg-background/40 p-4",
          receipt.imageUrl ? "min-h-72 lg:min-h-96" : "min-h-40",
        )}
      >
        {receipt.imageUrl && isPdf ? (
          <div className="flex flex-col items-center text-center">
            <FileText aria-hidden="true" className="mb-3 size-12 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">This receipt is a PDF.</p>
          </div>
        ) : receipt.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not optimizable by next/image
          <img
            alt={`Photo of the receipt${completed && receipt.merchant ? ` from ${receipt.merchant}` : ""}`}
            // On phones only the top of a long receipt shows (merchant and date); "Open full size" has the rest.
            className="max-h-80 w-full rounded-md object-cover object-top sm:w-auto sm:object-contain lg:max-h-[70vh]"
            src={receipt.imageUrl}
          />
        ) : (
          <div className="flex flex-col items-center text-center">
            <ReceiptText aria-hidden="true" className="mb-3 size-12 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">The file isn&apos;t available.</p>
          </div>
        )}
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate font-mono">
          {receipt.fileName ?? (isPdf ? "PDF" : "Photo")}
        </span>
        {receipt.imageUrl ? (
          <a
            className="inline-flex shrink-0 items-center gap-1 rounded-md font-medium text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
            href={receipt.imageUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {isPdf ? "Open PDF" : "Open full size"}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        ) : null}
      </div>
    </Card>
  );

  // Phones get Back from the top bar and Scan from the tab bar.
  const back = (
    <div className="mb-4 flex items-center justify-between gap-2 max-md:hidden">
      <Link
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3")}
        href="/app/receipts"
      >
        <ArrowLeft aria-hidden="true" />
        Receipts
      </Link>
      <Link className={buttonVariants({ variant: "ghost", size: "sm" })} href="/app">
        <Upload aria-hidden="true" />
        Upload another
      </Link>
    </div>
  );

  if (!completed) {
    return (
      <div className="mx-auto max-w-6xl">
        <ProcessingPoller id={receipt.id} status={receipt.status} />
        {back}
        {header}
        {inFlight ? (
          <div
            className="mb-6 flex items-start gap-3 rounded-lg border border-primary/25 bg-primary/10 p-4 text-sm"
            role="status"
          >
            <Loader2
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
            />
            <div>
              <p className="font-medium">Scanning this receipt</p>
              <p className="mt-1 text-muted-foreground">
                This usually takes a few seconds and the page updates by itself. You can leave; the
                result is saved to Receipts.
              </p>
            </div>
          </div>
        ) : null}
        {failed ? (
          <Alert
            className="mb-6 flex flex-col gap-4 p-4 has-[>svg]:gap-x-4 sm:flex-row sm:items-start"
            variant="destructive"
          >
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 max-sm:hidden" />
            <div className="min-w-0 flex-1">
              <AlertTitle>This receipt couldn&apos;t be scanned</AlertTitle>
              <AlertDescription className="mt-1">
                {/* The generic message repeats the heading, so say only the useful part. */}
                {!receipt.errorMessage || receipt.errorMessage === EXTRACTION_FAILED_MESSAGE
                  ? `${fallback.cause} ${canRetry ? `Try again, or ${fallback.upload}` : `You can ${fallback.upload}`}`
                  : canRetry
                    ? receipt.errorMessage
                    : withoutRetryAdvice(receipt.errorMessage)}
              </AlertDescription>
              <p className="mt-2 text-xs text-muted-foreground">
                {canRetry
                  ? `${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left for this ${noun}. Your first ${FREE_FAILED_ROUNDS} failed scans each day don't count toward your daily limit.`
                  : triesLeft > 0
                    ? onlyTheyCan(receipt.uploader, `try this ${noun} again`)
                    : `This ${noun} was tried ${MAX_EXTRACTION_ATTEMPTS} times. Upload a clearer one instead.`}
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              {canRetry ? <RetryReceiptButton receiptId={receipt.id} /> : null}
              <Link
                className={buttonVariants({ variant: canRetry ? "outline" : "default" })}
                href="/app"
              >
                <Upload aria-hidden="true" />
                Upload a new {noun}
              </Link>
            </div>
          </Alert>
        ) : null}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {image}
          {failed ? (
            <Card className="p-5">
              <h2 className="text-sm font-medium">For a clearer {noun}</h2>
              <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-4 text-sm text-muted-foreground marker:text-primary">
                {isPdf ? (
                  <>
                    <li>Check the PDF opens and shows the receipt, not a cover page.</li>
                    <li>If it is a scan, scan again at a higher resolution.</li>
                    <li>Or take a photo of the paper receipt instead.</li>
                  </>
                ) : (
                  <>
                    <li>Lay the receipt flat, without folds.</li>
                    <li>Use even light and avoid glare and shadows.</li>
                    <li>Keep the whole receipt in the frame, including the total.</li>
                    <li>Hold the phone still so the text is sharp.</li>
                  </>
                )}
              </ul>
            </Card>
          ) : null}
          {inFlight ? (
            <Card aria-hidden="true" className="p-5">
              <p className="mb-4 text-sm text-muted-foreground">
                The merchant, date, line items and totals appear here.
              </p>
              <div className="grid grid-cols-2 gap-4">
                {Array.from({ length: 6 }, (_, i) => (
                  <div className="space-y-2" key={i}>
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="h-4 w-28" />
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    );
  }

  // Line items can't be edited, so a review is the only way to clear their warnings.
  const reviewed = receipt.reviewedAt !== null;
  const isLowLine = (item: ReceiptWithItems["items"][number]) =>
    !reviewed && item.needsCheck === true;
  const lowLines = receipt.items.filter(isLowLine);
  const marks = reviewed ? {} : fieldMarks(receipt);
  const totals = reviewed ? null : totalsView(receipt, money);
  // Printed on some receipts only, so the optional amounts and numbers show only when read.
  const optional: [string, string | null][] = [
    ["Bill number", receipt.invoiceNumber],
    ["Merchant tax ID", receipt.merchantTaxId],
    ["Subtotal", money(receipt.subtotal)],
    ["Discount", money(receipt.discount)],
    ["Service charge", money(receipt.serviceCharge)],
    ["Tax", money(receipt.tax)],
    ["Tip", money(receipt.tip)],
  ];

  const details = (
    <Card>
      <div className="border-b border-border py-4 pr-28 pl-5">
        <h2 className="text-sm font-medium">Details</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          These are the values that go in the CSV.
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-4">
        <div className="col-span-2">
          <Field label="Merchant" mark={marks.merchant}>
            {receipt.merchant}
          </Field>
        </div>
        <Field label="Date" mark={marks.receiptDate}>
          {receipt.receiptDate ? (
            <ReceiptDate
              calendar={receipt.receiptDateCalendar}
              date={receipt.receiptDate}
              fallback={<NotFound />}
              stacked
            />
          ) : null}
        </Field>
        <Field label="Category">{receipt.category}</Field>
        <Field label="Currency" mark={marks.currency} mono>
          {currency}
        </Field>
        {optional.map(([label, value]) =>
          value ? (
            <Field key={label} label={label} mono>
              {value}
            </Field>
          ) : null,
        )}
      </dl>
      <div className={cn("border-t border-border px-5 py-4", marks.total && WARNING_ROW)}>
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm font-medium">Total</span>
            {marks.total && receipt.total ? <Mark>{marks.total}</Mark> : null}
          </div>
          <span
            className={cn(
              "font-mono text-xl font-semibold tabular-nums",
              marks.total ? "text-foreground" : "text-primary",
            )}
          >
            {money(receipt.total) ?? (marks.total ? <Mark>{marks.total}</Mark> : <NotFound />)}
          </span>
        </div>
        {totals ? (
          <>
            <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{totals.sumLabel}</dt>
              <dd className="text-right font-mono tabular-nums">{totals.sum}</dd>
              <dt className="text-muted-foreground">{totals.gapLabel}</dt>
              <dd className="text-right font-mono font-semibold tabular-nums">{totals.gap}</dd>
            </dl>
            {totals.note ? (
              <p className="mt-2 text-xs text-muted-foreground">{totals.note}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Card>
  );

  const items = (
    <Card className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Line items</h2>
          {marks.items ? <Mark>{marks.items}</Mark> : null}
        </div>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {receipt.items.length} {receipt.items.length === 1 ? "line" : "lines"}
        </span>
      </div>
      {receipt.items.length > 0 ? (
        <table className="w-full text-sm">
          <thead className="sr-only">
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Quantity</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {receipt.items.map((item) => {
              const low = isLowLine(item);
              return (
                <tr className={cn(low && WARNING_ROW)} key={item.id}>
                  <td className="py-3 pr-3 pl-5 align-top">
                    <span className="block break-words">{item.name}</span>
                    {low ? (
                      <span className="mt-1 flex items-center gap-1 text-xs text-warning">
                        <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
                        Check this line against the {noun}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-right align-top font-mono whitespace-nowrap text-muted-foreground tabular-nums">
                    × {item.quantity}
                  </td>
                  <td className="py-3 pr-5 pl-3 text-right align-top font-mono whitespace-nowrap tabular-nums">
                    {money(item.totalPrice) ?? "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="px-5 py-6 text-sm text-muted-foreground">
          No line items were found on this receipt. The totals above can still be corrected.
        </p>
      )}
      <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
        {lowLines.length > 0 ? "Marked lines don't add up. " : null}
        Line items can&apos;t be edited yet.
      </p>
    </Card>
  );

  // Right after a receipt was read: the moment the app has shown what it's for.
  const footer = <InstallOfferCard />;

  return (
    <ReceiptReviewProvider receipt={receipt} viewerName={viewerName}>
      <ReceiptEditingProvider>
        <div className="mx-auto max-w-6xl">
          {back}
          {header}
          <ReceiptWorkspace
            canEdit={canEdit}
            checks={checksFor(receipt, money)}
            details={details}
            footer={footer}
            image={image}
            items={items}
            receipt={receipt}
            whoCanEdit={onlyTheyCan(receipt.uploader, "change or review this receipt")}
          />
        </div>
      </ReceiptEditingProvider>
    </ReceiptReviewProvider>
  );
}
