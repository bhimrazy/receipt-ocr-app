"use client";

import { RECEIPT_CATEGORIES } from "@receipt-ocr/ai/categories";
import type { ReceiptWithItems } from "@receipt-ocr/core";
import { adToBs, bsIso, type ReceiptCalendar } from "@receipt-ocr/calendar";
import {
  AMOUNT_FIELDS,
  EARLIEST_RECEIPT_DATE,
  latestReceiptDate,
  parseCurrencyField,
} from "@receipt-ocr/core/receipt-fields";
import { Button } from "@receipt-ocr/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@receipt-ocr/ui/components/card";
import { Input } from "@receipt-ocr/ui/components/input";
import { Alert } from "@receipt-ocr/ui/components/alert";
import { notify } from "@receipt-ocr/ui/components/toast";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@receipt-ocr/ui/components/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@receipt-ocr/ui/components/select";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Loader2, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LeaveGuard, type Leaving } from "@/components/leave-guard";
import { LineItemsEditor, lineFieldId, useLineDrafts } from "@/components/line-items-editor";
import { Mark } from "@/components/receipt-mark";
import { ReceiptPhotoButton } from "@/components/receipt-photo";
import { SAVE_ID, SaveBar } from "@/components/save-bar";
import { apiRequest, OFFLINE_MESSAGE } from "@/lib/api-request";
import { formatDate, formatReceiptMoney } from "@/lib/format";
import {
  keptLines,
  lineProblems,
  linesChanged,
  linesToSend,
  showProblems,
  valuesOf,
  type LineDraft,
  type LineField,
} from "@/lib/line-draft";
import { fieldMarks, TOTALS_MARK, totalsVerdict, type MarkedField } from "@/lib/receipt-checks";
import { useAfterPress } from "@/lib/use-after-press";
import {
  AMOUNT_KEYS,
  bsEntry,
  draftAmounts,
  draftChanges,
  draftFrom,
  draftProblems,
  type CheckedInput,
  type ReceiptDraft,
} from "@/lib/receipt-draft";

/** The details card, so the page can scroll to it. */
export const EDITOR_ID = "receipt-editor";
export const EDITOR_TITLE_ID = "receipt-editor-title";

const LEAVE: Record<Leaving, { title: string; confirmLabel: string }> = {
  link: { title: "Leave without saving?", confirmLabel: "Leave" },
  "sign-out": { title: "Sign out without saving?", confirmLabel: "Sign out" },
  "switch-workspace": { title: "Switch workspace without saving?", confirmLabel: "Switch" },
};

const labelClass = "text-xs text-muted-foreground";

/** Canonical list, plus the stored value when it isn't in it, so what you see is what saves. */
function categoryItems(current: string) {
  const items: { value: string; label: string }[] = RECEIPT_CATEGORIES.map((category) => ({
    value: category,
    label: category,
  }));
  if (current && !items.some((item) => item.value === current)) {
    items.unshift({ value: current, label: `${current} (unrecognised)` });
  }
  return items;
}

const CALENDARS: { value: ReceiptCalendar; label: string; name: string }[] = [
  { value: "gregory", label: "AD", name: "Gregorian (AD)" },
  { value: "bikram-sambat", label: "BS", name: "Bikram Sambat (BS)" },
];

// The selected segment is told apart by its fill and edge, not by colour alone (as the theme toggle).
const segmentClass =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-background aria-checked:text-foreground aria-checked:inset-ring aria-checked:inset-ring-border md:min-h-7";

const describedBy = (...ids: (string | false | null | undefined)[]) =>
  ids.filter(Boolean).join(" ") || undefined;

/** AD · BS as a radio group: arrow keys move and select, Tab leaves. */
function CalendarToggle({
  value,
  onChange,
}: {
  value: ReceiptCalendar;
  onChange: (value: ReceiptCalendar) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function choose(index: number) {
    const option = CALENDARS[(index + CALENDARS.length) % CALENDARS.length]!;
    onChange(option.value);
    refs.current[CALENDARS.indexOf(option)]?.focus();
  }
  return (
    <div
      aria-label="Calendar the receipt prints"
      className="inline-flex gap-0.5 rounded-lg border border-border bg-muted p-0.5"
      role="radiogroup"
    >
      {CALENDARS.map((option, index) => (
        <button
          aria-checked={value === option.value}
          aria-label={option.name}
          className={segmentClass}
          key={option.value}
          onClick={() => choose(index)}
          onKeyDown={(event) => {
            const next = {
              ArrowRight: index + 1,
              ArrowDown: index + 1,
              ArrowLeft: index - 1,
              ArrowUp: index - 1,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            choose(next);
          }}
          ref={(node) => {
            refs.current[index] = node;
          }}
          role="radio"
          tabIndex={value === option.value ? 0 : -1}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

type SaveError = { message: string; changed?: boolean };

const LATEST_ID = "load-latest";

/**
 * Correcting extracted values. Showing a confidence score without a way to fix
 * a wrong reading leaves the user stuck with data they know is wrong, so every
 * human-correctable field and line is editable here. Everything else — status,
 * confidence, the raw extraction — stays server-owned.
 *
 * What was loaded is kept with the draft, so a refresh of the page never changes a form someone is typing in.
 */
export function ReceiptEditor({
  receipt,
  startLine,
  refreshing,
  onCancel,
  onSaved,
  onLoadLatest,
}: {
  receipt: ReceiptWithItems;
  /** The line to open first. */
  startLine?: string;
  /** The page is loading the receipt again. */
  refreshing: boolean;
  onCancel: () => void;
  /** `next`: the receipt to review after this one, null for none, undefined when it isn't known. */
  onSaved: (next: string | null | undefined) => void;
  /** Loads the receipt again and starts the form over with it. `version` is the one this form has. */
  onLoadLatest: (version: string) => void;
}) {
  const [initial] = useState<ReceiptDraft>(() => draftFrom(receipt));
  const [version] = useState(() => new Date(receipt.updatedAt).toISOString());
  const afterPress = useAfterPress();
  const [draft, setDraft] = useState<ReceiptDraft>(initial);
  // Checked once left, then as it is typed, so a message never appears mid-number and goes as soon as it's fixed.
  const [left, setLeft] = useState<ReadonlySet<CheckedInput>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const [categories] = useState(() => categoryItems(receipt.category ?? "Other"));
  const latest = latestReceiptDate(receipt.createdAt);
  const bs = draft.receiptDateCalendar === "bikram-sambat";
  const entry = bs ? bsEntry(draft.receiptDateBs, latest) : null;
  const changes = draftChanges(draft, initial, latest);
  const problems = draftProblems(draft, initial);
  const problem = (key: CheckedInput) => (left.has(key) ? problems[key] : undefined);

  const parsedCurrency = parseCurrencyField(draft.currency);
  const currency = "value" in parsedCurrency ? parsedCurrency.value : null;
  const money = (value: string | null) => formatReceiptMoney(value, currency);
  const drafts = useLineDrafts(receipt, currency, startLine);
  const dirty = Object.keys(changes).length > 0 || linesChanged(drafts.lines);
  const verdict = totalsVerdict(
    { ...draftAmounts(draft), items: keptLines(drafts.lines).map(valuesOf) },
    money,
  );
  const reviewed = receipt.reviewedAt !== null;
  const marks = reviewed ? {} : fieldMarks(receipt);
  /** What the page marked, until it is changed; the total's mark follows the live check, which may blame the lines. */
  const mark = (key: MarkedField) => {
    if (key === "total" && verdict.about === "total") return TOTALS_MARK;
    const read: readonly string[] = key === "total" ? AMOUNT_KEYS : [key];
    if (read.some((field) => field in changes) || marks[key] === TOTALS_MARK) return undefined;
    return marks[key];
  };
  const markLine = (key: MarkedField) =>
    mark(key) ? (
      <Mark className="mt-0" id={`${key}-mark`}>
        {mark(key)}
      </Mark>
    ) : null;

  const cancel = () => (dirty ? setConfirmOpen(true) : onCancel());

  /** What a checked input needs to say it's wrong; its `FieldError` has the matching id. */
  const checked = (key: CheckedInput) => ({
    "aria-describedby": describedBy(
      problem(key) && `${key}-error`,
      (key === "currency" || key === "total") && mark(key) && `${key}-mark`,
    ),
    "aria-invalid": problem(key) !== undefined,
    onBlur: () => afterPress(() => setLeft((now) => new Set(now).add(key))),
  });

  /** A failed save's message goes once something is typed; a changed receipt's stays, as typing can't help there. */
  const clearError = () => setError((now) => (now?.changed ? now : null));

  function set<K extends keyof ReceiptDraft>(key: K, value: ReceiptDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  /** Switching keeps the day: the other field is filled from the one in use. */
  function switchCalendar(calendar: ReceiptCalendar) {
    setDraft((current) => {
      if (calendar === current.receiptDateCalendar) return current;
      if (calendar === "bikram-sambat") {
        const day = current.receiptDate ? adToBs(current.receiptDate) : null;
        return { ...current, receiptDateCalendar: calendar, receiptDateBs: day ? bsIso(day) : "" };
      }
      const typed = bsEntry(current.receiptDateBs, latest);
      return {
        ...current,
        receiptDateCalendar: calendar,
        receiptDate: "ad" in typed ? (typed.ad ?? "") : current.receiptDate,
      };
    });
  }

  /** Goes to what has to be fixed first, if anything. */
  function refuse(lines: LineDraft[]): boolean {
    // The reason is under the field; send the user there rather than repeat it, and drop an earlier
    // server error that no longer applies.
    const wrong = entry && "error" in entry ? "receiptDate" : Object.keys(problems)[0];
    if (wrong) {
      setLeft(new Set(Object.keys(problems) as CheckedInput[]));
      setError(null);
      document.getElementById(wrong)?.focus();
      return true;
    }
    // Lines nobody touched aren't sent, so a name the reader missed doesn't stop a correction elsewhere.
    const bad = linesChanged(lines)
      ? lines.filter((line) => Object.keys(lineProblems(line)).length > 0)
      : [];
    if (!bad[0]) return false;
    setError(
      bad.length > 1 ? { message: `${bad.length} lines need a fix before you can save.` } : null,
    );
    drafts.openLine(
      bad[0].key,
      Object.keys(lineProblems(bad[0]))[0] as LineField,
      showProblems(lines),
    );
    return true;
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const lines = drafts.settle();
    if (refuse(lines)) return;
    if (!dirty) {
      onCancel();
      return;
    }
    setSaving(true);
    setError(null);
    const result = await apiRequest<{ next?: string | null }>(
      `/api/receipts/${receipt.id}`,
      "PATCH",
      { ...changes, ...(linesChanged(lines) ? { items: linesToSend(lines) } : {}), version },
      "Couldn't save your changes. Try again.",
    );
    if (!result.ok) {
      const changed = result.kind === "changed";
      const message =
        result.error === OFFLINE_MESSAGE
          ? "Couldn't save your changes. Check your connection and try again."
          : result.error;
      flushSync(() => {
        setSaving(false);
        setError({ message, changed });
      });
      document.getElementById(changed ? LATEST_ID : SAVE_ID)?.focus({ preventScroll: true });
      return;
    }
    setSaving(false);
    // Saving a scanned receipt also marks it reviewed (core's updateReceipt), so its warnings go: numbers that are
    // still off are only said here.
    const off = verdict.still;
    const saved =
      receipt.status === "completed" && !receipt.reviewedAt
        ? "Saved and marked reviewed"
        : "Saved your changes";
    if (off) notify.warning(saved, { description: off });
    else notify.success(saved);
    onSaved(result.data.next);
  }

  function cancelOnEscape(event: React.KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || saving)
      return;
    // An open list or dialog is a portal: its Escape bubbles here through React, not the page.
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    cancel();
  }

  return (
    <form className="flex min-w-0 flex-col gap-5" onKeyDown={cancelOnEscape} onSubmit={save}>
      {/* Inert while saving: what is typed then wouldn't be in the save. */}
      <div className="flex min-w-0 flex-col gap-5" inert={saving} onChange={clearError}>
        <Card className="md:scroll-mt-6" id={EDITOR_ID}>
          <CardHeader>
            <CardTitle
              className="flex items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              id={EDITOR_TITLE_ID}
              tabIndex={-1}
            >
              <Pencil aria-hidden="true" className="size-5 text-primary" />
              Correct the details
            </CardTitle>
            <CardDescription>
              Fix anything that was misread, and leave empty what isn&apos;t printed. Your
              corrections are what gets exported.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field className="sm:col-span-2">
                <FieldLabel className={labelClass} htmlFor="merchant">
                  Merchant
                </FieldLabel>
                <Input
                  aria-describedby={describedBy(mark("merchant") && "merchant-mark")}
                  id="merchant"
                  maxLength={200}
                  onChange={(event) => set("merchant", event.target.value)}
                  placeholder="Merchant name"
                  value={draft.merchant}
                />
                {markLine("merchant")}
              </Field>

              <Field className="sm:col-span-2">
                <div className="flex items-center justify-between gap-3">
                  <FieldLabel className={labelClass} htmlFor="receiptDate">
                    Date
                  </FieldLabel>
                  <CalendarToggle onChange={switchCalendar} value={draft.receiptDateCalendar} />
                </div>
                {bs ? (
                  <>
                    <Input
                      aria-describedby={describedBy(
                        "receiptDate-preview",
                        mark("receiptDate") && "receiptDate-mark",
                      )}
                      aria-invalid={entry !== null && "error" in entry}
                      autoComplete="off"
                      id="receiptDate"
                      inputMode="numeric"
                      onChange={(event) => set("receiptDateBs", event.target.value)}
                      placeholder="YYYY-MM-DD (BS)"
                      value={draft.receiptDateBs}
                    />
                    <FieldDescription
                      aria-live="polite"
                      className={cn(
                        "text-xs",
                        entry &&
                          "error" in entry &&
                          draft.receiptDateBs.trim() &&
                          "text-destructive",
                      )}
                      id="receiptDate-preview"
                    >
                      {entry && "ad" in entry
                        ? entry.ad
                          ? `${formatDate(entry.ad)} in AD`
                          : "Year, month and day in Bikram Sambat."
                        : entry?.error}
                    </FieldDescription>
                  </>
                ) : (
                  <Input
                    aria-describedby={describedBy(mark("receiptDate") && "receiptDate-mark")}
                    id="receiptDate"
                    max={latest}
                    min={EARLIEST_RECEIPT_DATE}
                    onChange={(event) => set("receiptDate", event.target.value)}
                    placeholder="YYYY-MM-DD"
                    type="date"
                    value={draft.receiptDate}
                  />
                )}
                {markLine("receiptDate")}
              </Field>

              <Field>
                <FieldLabel className={labelClass} htmlFor="category">
                  Category
                </FieldLabel>
                <Select
                  items={categories}
                  onValueChange={(value) => value && set("category", value as string)}
                  value={draft.category}
                >
                  <SelectTrigger className="w-full" id="category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {categories.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel className={labelClass} htmlFor="currency">
                  Currency
                </FieldLabel>
                <Input
                  {...checked("currency")}
                  autoCapitalize="characters"
                  autoComplete="off"
                  id="currency"
                  onChange={(event) => set("currency", event.target.value.toUpperCase())}
                  placeholder="3-letter code"
                  value={draft.currency}
                />
                <FieldError className="text-xs" id="currency-error">
                  {problem("currency")}
                </FieldError>
                {markLine("currency")}
              </Field>

              <Field>
                <FieldLabel className={labelClass} htmlFor="invoiceNumber">
                  Bill number
                </FieldLabel>
                <Input
                  autoComplete="off"
                  id="invoiceNumber"
                  maxLength={64}
                  onChange={(event) => set("invoiceNumber", event.target.value)}
                  placeholder="As printed"
                  value={draft.invoiceNumber}
                />
              </Field>

              <Field>
                <FieldLabel className={labelClass} htmlFor="merchantTaxId">
                  Merchant tax ID
                </FieldLabel>
                <Input
                  autoComplete="off"
                  id="merchantTaxId"
                  maxLength={32}
                  onChange={(event) => set("merchantTaxId", event.target.value)}
                  placeholder="PAN, VAT or GST number"
                  value={draft.merchantTaxId}
                />
              </Field>

              {AMOUNT_KEYS.map((key) => (
                <Field key={key}>
                  <FieldLabel className={labelClass} htmlFor={key}>
                    {AMOUNT_FIELDS[key].label}
                  </FieldLabel>
                  <Input
                    {...checked(key)}
                    autoComplete="off"
                    className="font-mono tabular-nums"
                    id={key}
                    inputMode="decimal"
                    onChange={(event) => set(key, event.target.value)}
                    value={draft[key]}
                  />
                  <FieldError className="text-xs" id={`${key}-error`}>
                    {problem(key)}
                  </FieldError>
                  {key === "total" ? markLine("total") : null}
                </Field>
              ))}
            </div>
          </CardContent>
        </Card>
        <LineItemsEditor
          afterPress={afterPress}
          currency={currency}
          drafts={drafts}
          marked={!reviewed}
          photo={
            <ReceiptPhotoButton
              receipt={receipt}
              returnTo={() =>
                drafts.openKey
                  ? document.getElementById(lineFieldId(drafts.openKey, drafts.lastField.current))
                  : null
              }
            />
          }
        />
      </div>
      <SaveBar onCancel={cancel} savable={!error?.changed} saving={saving} verdict={verdict}>
        {error ? (
          <Alert
            className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
            variant="destructive"
          >
            <span className="min-w-0 flex-1 basis-60">
              {error.message}
              {error.changed ? " Loading the latest replaces what you typed here." : null}
            </span>
            {error.changed ? (
              <Button
                className="ml-auto"
                disabled={refreshing}
                id={LATEST_ID}
                onClick={() => onLoadLatest(version)}
                size="sm"
                type="button"
              >
                {refreshing ? (
                  <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                ) : null}
                Load the latest
              </Button>
            ) : null}
          </Alert>
        ) : null}
      </SaveBar>
      <ConfirmDialog
        cancelLabel="Keep editing"
        confirmLabel="Discard changes"
        description="Your changes to this receipt haven't been saved."
        destructive
        onConfirm={onCancel}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title="Discard your changes?"
      />
      <LeaveGuard
        dialog={(leaving) => ({
          ...LEAVE[leaving],
          description: saving
            ? "Your changes to this receipt are still being saved. If that fails, you'll lose them."
            : "Your changes to this receipt haven't been saved.",
          cancelLabel: "Keep editing",
        })}
        holding={dirty}
      />
    </form>
  );
}
