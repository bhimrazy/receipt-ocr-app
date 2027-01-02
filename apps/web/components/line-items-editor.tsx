"use client";

import type { ReceiptWithItems } from "@receipt-ocr/core";
import { MAX_RECEIPT_ITEMS } from "@receipt-ocr/core/receipt-fields";
import { Button } from "@receipt-ocr/ui/components/button";
import { Card } from "@receipt-ocr/ui/components/card";
import { Input } from "@receipt-ocr/ui/components/input";
import { Label } from "@receipt-ocr/ui/components/label";
import { Textarea } from "@receipt-ocr/ui/components/textarea";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { ArrowDown, Minus, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { lineRowClass, LineText, WARNING_ROW } from "@/components/line-text";
import { Mark } from "@/components/receipt-mark";
import { formatReceiptMoney } from "@/lib/format";
import {
  calculation,
  canAddLine,
  fieldChanged,
  foldLine,
  isBlank,
  isChanged,
  keptLines,
  lineMark,
  lineNote,
  linesFrom,
  newLine,
  plainAmount,
  revertLine,
  shownProblems,
  suggestedAmount,
  typedAmount,
  typeInLine,
  valuesOf,
  type LineDraft,
  type LineField,
} from "@/lib/line-draft";

/** The card, so the page can scroll to it. */
export const LINES_ID = "receipt-lines";
const ADD_ID = "add-line";

const rowId = (key: string) => `line-${key}`;
const nextId = (key: string) => `${rowId(key)}-next`;
export const lineFieldId = (key: string, field: LineField) => `line-${key}-${field}`;

/** What to focus to start at the top of the list. */
export const firstLineId = (receipt: ReceiptWithItems) =>
  receipt.items[0] ? `${rowId(receipt.items[0].id)}-edit` : ADD_ID;

const NUMBER_LABELS = { quantity: "Qty", unitPrice: "Unit price", totalPrice: "Amount" } as const;

/** Nearest, so a line already in view doesn't move. The root's scroll padding keeps it clear of the bars. */
const reveal = (element: Element | null) => element?.scrollIntoView({ block: "nearest" });

function focusById(id: string) {
  const element = document.getElementById(id);
  element?.focus({ preventScroll: true });
  reveal(element);
}

function focusField(key: string, field: LineField) {
  const input = document.getElementById(lineFieldId(key, field));
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
  input.focus({ preventScroll: true });
  // A number is usually retyped, a name usually corrected.
  if (field === "name") input.setSelectionRange(input.value.length, input.value.length);
  else input.select();
  reveal(document.getElementById(rowId(key)));
  reveal(input);
}

/**
 * The lines being edited, one open at a time. Changes are flushed before focus moves: the field has to exist, and a
 * phone opens its keypad only for a focus made during the tap.
 */
export function useLineDrafts(receipt: ReceiptWithItems, currency: string | null, start?: string) {
  const [lines, setLines] = useState(() => linesFrom(receipt));
  const [open, setOpen] = useState(() => {
    const before = lines.find((line) => line.key === start);
    return before ? { key: before.key, before } : null;
  });
  const added = useRef(0);
  const lastField = useRef<LineField>("totalPrice");

  const folded = () => (open ? foldLine(lines, open.key) : lines);
  const replace = (key: string, next: (line: LineDraft) => LineDraft) =>
    setLines((now) => now.map((line) => (line.key === key ? next(line) : line)));

  function openLine(key: string, field: LineField = "name", from: LineDraft[] = folded()) {
    const before = from.find((line) => line.key === key);
    if (!before) return;
    // The line above folds as this one opens; hold this one where it was pressed.
    const top = () => document.getElementById(rowId(key))?.getBoundingClientRect().top ?? 0;
    const was = top();
    flushSync(() => {
      setLines(from);
      setOpen({ key, before });
    });
    window.scrollBy({ top: top() - was, behavior: "instant" });
    focusField(key, field);
  }

  function close(focus: string) {
    flushSync(() => {
      setLines(folded());
      setOpen(null);
    });
    focusById(focus);
  }

  /** The same field on the next line, and after the last one Add line. */
  function next(field: LineField = lastField.current) {
    const live = lines.filter((line) => !line.removed);
    const following = live[live.findIndex((line) => line.key === open?.key) + 1];
    if (following) openLine(following.key, field);
    else close(ADD_ID);
  }

  return {
    lines,
    openKey: open?.key ?? null,
    lastField,
    openLine,
    next,
    /** Folds the open line and gives the list a save would take. */
    settle() {
      const now = folded();
      setLines(now);
      setOpen(null);
      return now;
    },
    type(key: string, field: LineField, text: string) {
      replace(key, (line) => typeInLine(line, field, text, currency));
    },
    leave(key: string, field: LineField) {
      replace(key, (line) =>
        // A new line is still being filled in, so its empty name isn't wrong yet.
        field === "name" && !line.loaded && !line.name.trim()
          ? line
          : { ...line, left: new Set(line.left).add(field) },
      );
    },
    /** Puts an amount in for the person and leaves them on it. */
    setAmount(key: string, amount: string) {
      flushSync(() => replace(key, (line) => typeInLine(line, "totalPrice", amount, currency)));
      focusField(key, "totalPrice");
    },
    /** Takes the amount the numbers give. The line is done, so focus moves on and a phone's keypad closes. */
    accept(key: string, amount: string) {
      flushSync(() => replace(key, (line) => typeInLine(line, "totalPrice", amount, currency)));
      focusById(nextId(key));
    },
    revert(key: string) {
      flushSync(() => replace(key, revertLine));
      focusField(key, "totalPrice");
    },
    add() {
      const line = newLine(`new-${++added.current}`);
      openLine(line.key, "name", [...folded(), line]);
    },
    remove(key: string) {
      if (lines.some((line) => line.key === key && isBlank(line))) return close(ADD_ID);
      flushSync(() => {
        replace(key, (line) => ({ ...line, removed: true }));
        setOpen(null);
      });
      // On the line, not its Undo: a second Enter would put it back.
      focusById(rowId(key));
    },
    restore(key: string) {
      flushSync(() => replace(key, (line) => ({ ...line, removed: false })));
      focusById(`${rowId(key)}-edit`);
    },
    /** Escape: the open line as it was when it was opened. */
    putBack() {
      if (!open) return;
      const { key, before } = open;
      flushSync(() => {
        setLines((now) =>
          now.flatMap((line) => (line.key !== key ? [line] : isBlank(before) ? [] : [before])),
        );
        setOpen(null);
      });
      focusById(isBlank(before) ? ADD_ID : `${rowId(key)}-edit`);
    },
  };
}

export type LineDrafts = ReturnType<typeof useLineDrafts>;

/** The list in the edit form: lines to read, one of them open. */
export function LineItemsEditor({
  drafts,
  currency,
  marked,
  afterPress,
  photo,
}: {
  drafts: LineDrafts;
  currency: string | null;
  /** Point out lines whose numbers disagree: not on a receipt someone has reviewed. */
  marked: boolean;
  afterPress: (run: () => void) => void;
  photo?: React.ReactNode;
}) {
  const { lines, openKey } = drafts;
  const live = lines.filter((line) => !line.removed);
  const count = keptLines(lines).length;
  return (
    <Card aria-labelledby="lines-heading" className="overflow-clip" id={LINES_ID} role="region">
      <div className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium" id="lines-heading">
            Line items
          </h2>
          <p className="text-xs text-muted-foreground">
            {count} {count === 1 ? "line" : "lines"}
          </p>
        </div>
        {photo}
      </div>
      {lines.length > 0 ? (
        <ol className="@container divide-y divide-border">
          {lines.map((line) => {
            const number = live.indexOf(line) + 1;
            return line.removed ? (
              <RemovedLine key={line.key} line={line} onRestore={() => drafts.restore(line.key)} />
            ) : line.key === openKey ? (
              <OpenLine
                afterPress={afterPress}
                currency={currency}
                drafts={drafts}
                key={line.key}
                line={line}
                number={number}
                of={live.length}
              />
            ) : (
              <ClosedLine
                currency={currency}
                key={line.key}
                line={line}
                marked={marked}
                number={number}
                onOpen={(field) => drafts.openLine(line.key, field)}
              />
            );
          })}
        </ol>
      ) : (
        <p className="p-5 text-sm text-muted-foreground">
          No line items were found on this receipt.
        </p>
      )}
      <div className="flex items-center border-t border-border px-3 py-2">
        {canAddLine(lines) ? (
          <Button id={ADD_ID} onClick={() => drafts.add()} size="sm" type="button" variant="ghost">
            <Plus aria-hidden="true" />
            Add line
          </Button>
        ) : (
          // Takes the focus Add line would get after the last line.
          <p
            className="rounded-sm px-2 py-1 text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            id={ADD_ID}
            tabIndex={-1}
          >
            A receipt can have up to {MAX_RECEIPT_ITEMS} lines.
          </p>
        )}
      </div>
    </Card>
  );
}

function ClosedLine({
  line,
  number,
  currency,
  marked,
  onOpen,
}: {
  line: LineDraft;
  number: number;
  currency: string | null;
  marked: boolean;
  onOpen: (field: LineField) => void;
}) {
  const values = valuesOf(line);
  const problem = shownProblems(line)[0]?.message;
  const mark = marked && !problem ? lineMark(values, currency) : null;
  const label = [
    values.name || "no name",
    calculation(values, currency),
    formatReceiptMoney(values.totalPrice, currency) ?? "no amount",
  ]
    .filter(Boolean)
    .join(", ");
  const note = lineNote(line, currency);
  return (
    <li className={cn(mark && WARNING_ROW)} id={rowId(line.key)}>
      <button
        aria-label={[`Line ${number}: ${label}`, problem ?? mark, note?.text, "Edit"]
          .filter(Boolean)
          .map((part) => part!.replace(/\.$/, ""))
          .join(". ")}
        className={cn(
          lineRowClass(true),
          "group/line transition-colors outline-none hover:bg-wash-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-wash",
        )}
        id={`${rowId(line.key)}-edit`}
        // A marked line opens on the amount, the likely mistake. Another one on the words that were pressed, or the
        // amount beside them; from the keyboard (no `detail`) on the name.
        onClick={(event) => {
          if (mark) return onOpen("totalPrice");
          const part = (event.target as Element).closest<HTMLElement>("[data-field]");
          onOpen(event.detail ? ((part?.dataset.field as LineField) ?? "totalPrice") : "name");
        }}
        type="button"
      >
        <LineText currency={currency} mark={mark} values={values}>
          <Pencil
            aria-hidden="true"
            className="col-start-3 row-start-1 mt-1 size-3.5 text-muted-foreground group-hover/line:text-foreground @min-[30rem]:col-start-4"
          />
          {problem ? (
            <span className="col-span-full mt-1 text-xs text-destructive">{problem}</span>
          ) : null}
          {note ? (
            <span className="col-span-full mt-1 text-xs text-muted-foreground">
              {note.was ? (
                <>
                  Edited, was <del className="font-mono tabular-nums">{note.was}</del>
                </>
              ) : (
                note.text
              )}
            </span>
          ) : null}
        </LineText>
      </button>
    </li>
  );
}

function RemovedLine({ line, onRestore }: { line: LineDraft; onRestore: () => void }) {
  const name = line.name.trim() || "the line";
  return (
    <li
      className="flex min-h-11 items-center gap-3 py-1 pr-2 pl-5 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      id={rowId(line.key)}
      tabIndex={-1}
    >
      <span className="min-w-0 flex-1 wrap-anywhere">Removed {name}</span>
      <Button
        aria-label={`Undo, put ${name} back`}
        onClick={onRestore}
        size="sm"
        type="button"
        variant="outline"
      >
        <Undo2 aria-hidden="true" />
        Undo
      </Button>
    </li>
  );
}

const labelClass = "text-xs text-muted-foreground";

function OpenLine({
  line,
  number,
  of,
  currency,
  drafts,
  afterPress,
}: {
  line: LineDraft;
  number: number;
  of: number;
  currency: string | null;
  drafts: LineDrafts;
  afterPress: (run: () => void) => void;
}) {
  const { key } = line;
  const values = valuesOf(line);
  const problems = shownProblems(line);
  const isWrong = (field: LineField) => problems.some((problem) => problem.field === field);
  const suggested = suggestedAmount(values, currency);
  const amount = Number(values.totalPrice);
  const negative = amount < 0;
  const hintId = `${rowId(key)}-hint`;
  const errorId = (field: LineField) => `${lineFieldId(key, field)}-error`;

  const input = (field: LineField) => ({
    "aria-describedby":
      [isWrong(field) && errorId(field), field === "totalPrice" && suggested !== null && hintId]
        .filter(Boolean)
        .join(" ") || undefined,
    "aria-invalid": isWrong(field),
    autoComplete: "off",
    enterKeyHint: "next" as const,
    id: lineFieldId(key, field),
    onBlur: () => afterPress(() => drafts.leave(key, field)),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      drafts.type(key, field, event.target.value),
    onFocus: () => {
      drafts.lastField.current = field;
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      // Enter also picks a suggestion while composing Devanagari or Japanese.
      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      drafts.next(field);
    },
    value: line[field],
  });

  return (
    <li id={rowId(key)}>
      <fieldset
        className="min-w-0 bg-wash-subtle px-4 pt-4 pb-2 shadow-[inset_3px_0_0_var(--primary)] @max-[20rem]:px-3 @min-[30rem]:px-5"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          // Only this line; the form asks about the rest on the next one.
          event.preventDefault();
          event.stopPropagation();
          drafts.putBack();
        }}
      >
        <legend className="sr-only">
          Line {number} of {of}
        </legend>
        <div className="grid grid-cols-[4.25rem_minmax(0,1fr)_minmax(0,1fr)] items-start gap-x-2 gap-y-3 @max-[20rem]:grid-cols-[3.375rem_minmax(0,1fr)_minmax(0,1fr)] @max-[20rem]:gap-x-1.5 @min-[30rem]:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_6.5rem]">
          <div className="flex flex-col gap-1.5 @max-[30rem]:col-span-full">
            <Label className={labelClass} htmlFor={lineFieldId(key, "name")}>
              Item
            </Label>
            <Textarea
              {...input("name")}
              className="min-h-10 resize-none wrap-anywhere max-md:min-h-11"
              maxLength={300}
              rows={1}
            />
          </div>
          {(["quantity", "unitPrice", "totalPrice"] as const).map((field) => (
            <div className="flex min-w-0 flex-col gap-1.5" key={field}>
              <Label className={labelClass} htmlFor={lineFieldId(key, field)}>
                {NUMBER_LABELS[field]}
              </Label>
              <Input
                {...input(field)}
                className="px-2 text-right font-mono tabular-nums @max-[20rem]:px-1.5"
                inputMode="decimal"
              />
            </div>
          ))}
          {problems.map(({ field, message }) => (
            <p
              className="col-span-full -mt-1 text-xs text-destructive"
              id={errorId(field)}
              key={field}
              role="alert"
            >
              {message}
            </p>
          ))}
        </div>
        {suggested !== null ? (
          <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 md:min-h-8">
            <Mark className="mt-0 text-[0.8125rem] leading-5" id={hintId}>
              {calculation(values, currency)} is {plainAmount(suggested, currency)}
            </Mark>
            <Button
              className="ml-auto"
              onClick={() => drafts.accept(key, typedAmount(suggested, currency))}
              size="sm"
              type="button"
              variant="outline"
            >
              Use {formatReceiptMoney(suggested, currency)}
            </Button>
          </div>
        ) : null}
        {line.loaded && isChanged(line) ? (
          <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[0.8125rem] leading-5 md:min-h-8">
            <span className="min-w-0 wrap-anywhere text-muted-foreground">
              Was <LoadedLine currency={currency} line={line} />
            </span>
            <Button
              className="ml-auto"
              onClick={() => drafts.revert(key)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Undo2 aria-hidden="true" />
              Undo edit
            </Button>
          </div>
        ) : null}
        <div className="-mx-2 mt-1 flex items-center gap-1">
          <Button
            className="px-2.5 text-[0.8125rem]"
            onClick={() => drafts.remove(key)}
            type="button"
            variant="ghost"
          >
            <Trash2 aria-hidden="true" />
            Remove
          </Button>
          {/* A phone's number keypad has no minus key. */}
          <Button
            aria-label={negative ? "Make the amount a plus" : "Make the amount a minus"}
            className="hidden px-2.5 text-[0.8125rem] pointer-coarse:inline-flex"
            disabled={!amount}
            onClick={() =>
              drafts.setAmount(
                key,
                typedAmount(
                  (values.totalPrice ?? "").replace(/^(-?)/, negative ? "" : "-"),
                  currency,
                ),
              )
            }
            type="button"
            variant="ghost"
          >
            {negative ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
            {negative ? "Plus" : "Minus"}
          </Button>
          <Button
            className="ml-auto px-2.5 text-[0.8125rem] text-foreground"
            id={nextId(key)}
            onClick={() => drafts.next()}
            type="button"
            variant="ghost"
          >
            {number === of ? (
              "Done"
            ) : (
              <>
                Next line
                <ArrowDown aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </fieldset>
    </li>
  );
}

/** The parts of a line that were changed, as they were. */
function LoadedLine({ line, currency }: { line: LineDraft; currency: string | null }) {
  const { item, typed } = line.loaded!;
  const changed = (...fields: LineField[]) => fields.some((field) => fieldChanged(line, field));
  const parts = [
    changed("name") ? <span key="name">{typed.name || "no name"}</span> : null,
    changed("quantity", "unitPrice") ? (
      <span className="font-mono tabular-nums" key="numbers">
        {item.unitPrice === null
          ? `× ${item.quantity}`
          : `${item.quantity} × ${plainAmount(item.unitPrice, currency)}`}
      </span>
    ) : null,
    changed("totalPrice") ? (
      <span className="font-mono tabular-nums" key="amount">
        {item.totalPrice === null ? "no amount" : plainAmount(item.totalPrice, currency)}
      </span>
    ) : null,
  ].filter((part) => part !== null);
  return parts.map((part, index) => (index === 0 ? part : [", ", part]));
}
