"use client";

import type { ReceiptWithItems } from "@receipt-ocr/core";
import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import {
  Drawer,
  DrawerAction,
  DrawerContent,
  DrawerDescription,
  DrawerGroup,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@receipt-ocr/ui/components/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@receipt-ocr/ui/components/dropdown-menu";
import { notify } from "@receipt-ocr/ui/components/toast";
import {
  Download,
  LifeBuoy,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  RotateCw,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { apiRequest } from "@/lib/api-request";
import { recordReceiptExported } from "@/lib/app-use-actions";
import { csvFilename, receiptItemsToCsv } from "@/lib/csv";
import { firstLineId, lineFieldId, LINES_ID } from "@/components/line-items-editor";
import { EDITOR_ID, EDITOR_TITLE_ID, ReceiptEditor } from "@/components/receipt-editor";
import { DuplicateNotice, ReceiptChecks, useReview } from "@/components/receipt-review";
import { deleteWithCheck } from "@/components/step-up/confirm-delete";
import { useRetryReceipt } from "@/components/retry-receipt-button";
import { AppBarActions } from "@/components/app-nav";
import { downloadThenCount } from "@/lib/download-then-count";
import { firstToCorrect, likelyAnswer, type FirstToCorrect } from "@/lib/receipt-checks";
import { openSupportWidget } from "@/lib/support-widget";

function downloadBlob(contents: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function useDeleteReceipt(receipt: ReceiptWithItems) {
  const router = useRouter();
  return async (): Promise<string | void> => {
    const result = await deleteWithCheck(1, () =>
      apiRequest(
        `/api/receipts/${receipt.id}`,
        "DELETE",
        undefined,
        "Couldn't delete this receipt. Try again.",
      ),
    );
    if (!result.ok) return result.error;
    notify.success("Deleted the receipt");
    router.push("/app/receipts");
    router.refresh();
  };
}

/** Where the form starts. */
type Start = {
  /** The element to focus. */
  focus: string;
  /** What to bring to the top; without it the focused element goes in the middle. */
  top?: string;
  /** The line to open. */
  line?: string;
};

type Editing = {
  editing: Start | null;
  /** The page is loading the receipt again after a save: editing now would start from the old one. */
  refreshing: boolean;
  /** Loads the receipt again. */
  refresh: () => void;
  /** `focus: false` leaves moving to the form to the caller. */
  startEditing: (start: Start, options?: { focus: boolean }) => void;
  stop: () => void;
};

const EditingContext = createContext<Editing | null>(null);

const EDIT_DETAILS_ID = "edit-details";
const EDIT_LINES_ID = "edit-lines";

const DETAILS: Start = { focus: "merchant", top: EDITOR_ID };
const linesStart = (receipt: ReceiptWithItems): Start => ({
  focus: firstLineId(receipt),
  top: LINES_ID,
});

function startAt(first: FirstToCorrect, receipt: ReceiptWithItems): Start {
  if (!first || first === "merchant") return DETAILS;
  if (first === "items") return linesStart(receipt);
  if (typeof first === "string") return { focus: first };
  return { focus: lineFieldId(first.line, "totalPrice"), line: first.line };
}

/** Scrolls, then focuses: focus alone would leave the top of the form, or a field's label, off screen on a phone. */
function goToEditor({ focus, top }: Start) {
  const target = document.getElementById(focus);
  if (top) document.getElementById(top)?.scrollIntoView({ block: "start" });
  else target?.scrollIntoView({ block: "center" });
  target?.focus({ preventScroll: true });
  // A number is usually retyped.
  if (target instanceof HTMLInputElement && target.inputMode === "decimal") target.select();
}

/**
 * Edit state shared by the header actions (the phone sheet's "Edit details") and the
 * Details card, which sit in different parts of the page.
 */
export function ReceiptEditingProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Start | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const value: Editing = {
    editing,
    refreshing,
    refresh: () => startRefresh(() => router.refresh()),
    startEditing(start, { focus } = { focus: true }) {
      setEditing(start);
      // Move focus into the form so keyboard and screen-reader users land on it.
      if (focus) requestAnimationFrame(() => goToEditor(start));
    },
    stop: () => setEditing(null),
  };
  return <EditingContext.Provider value={value}>{children}</EditingContext.Provider>;
}

function useEditing() {
  const value = useContext(EditingContext);
  if (!value) throw new Error("useEditing needs ReceiptEditingProvider");
  return value;
}

function exportReceipt(receipt: ReceiptWithItems) {
  downloadThenCount(
    () =>
      downloadBlob(
        receiptItemsToCsv(receipt),
        csvFilename("receipt", receipt.merchant),
        "text/csv;charset=utf-8",
      ),
    recordReceiptExported,
  );
}

/** The page's filled button, unless checking or saving the receipt, or the next one to review, comes first. */
function ExportButton({ receipt, className }: { receipt: ReceiptWithItems; className?: string }) {
  const { needsReview, next, nextPending } = useReview();
  const { editing } = useEditing();
  const secondary = needsReview || editing !== null || nextPending || Boolean(next);
  return (
    <Button
      className={className}
      onClick={() => exportReceipt(receipt)}
      variant={secondary ? "outline" : "default"}
    >
      <Download aria-hidden="true" />
      Export CSV
    </Button>
  );
}

/**
 * Header actions. Desktop: Export CSV, with Report a problem and Delete in the overflow
 * menu (editing lives on the Details card); failed or still reading: Delete, and Report a problem
 * in the menu. Phones get the same choices plus Edit and Try again in a bottom sheet, and Export
 * CSV below the checks (`ReceiptWorkspace`). Edit and
 * Delete need `canEdit`. Report a problem needs `SupportWidget` on the page.
 */
export function ReceiptActions({
  receipt,
  canEdit,
  canRetry = false,
}: {
  receipt: ReceiptWithItems;
  canEdit: boolean;
  /** Failed with tries left. */
  canRetry?: boolean;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const remove = useDeleteReceipt(receipt);
  const { retry, pending: retrying } = useRetryReceipt(receipt.id);
  const editing = useContext(EditingContext);
  // Set by "Edit details", so closing the sheet focuses the form instead of the trigger.
  const focusForm = useRef(false);
  // Set by "Delete receipt": the confirm opens once the sheet has returned focus to its trigger,
  // so the dialog remembers a real element and Cancel (not <body>) gets focus.
  const confirmAfterSheet = useRef(false);
  const reportAfterSheet = useRef(false);
  const completed = receipt.status === "completed";
  const sheetTriggerRef = useRef<HTMLButtonElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  // Opens once the menu or sheet has closed, so it doesn't take focus back from the form; closing
  // the form returns focus to that trigger.
  const reportProblem = (returnFocus: HTMLElement | null) =>
    setTimeout(() => openSupportWidget("problem", { receiptId: receipt.id, returnFocus }), 0);

  /** Runs a sheet row's action after closing the sheet. */
  const fromSheet = (action: () => void) => () => {
    setSheetOpen(false);
    action();
  };

  const dialog = (
    <ConfirmDialog
      cancelLabel="Keep receipt"
      confirmLabel="Delete receipt"
      description="The photo, the extracted data and its line items are removed for everyone in this workspace. This can't be undone."
      destructive
      onConfirm={remove}
      onOpenChange={setConfirmOpen}
      open={confirmOpen}
      title={`Delete ${receipt.merchant ? `the ${receipt.merchant} receipt` : "this receipt"}?`}
    />
  );

  const canEditDetails = completed && canEdit && editing !== null && !editing.editing;

  // In the app bar, so it stays in reach while the receipt scrolls.
  const sheet = (
    <Drawer onOpenChange={setSheetOpen} open={sheetOpen}>
      <AppBarActions>
        <DrawerTrigger
          render={
            <Button
              aria-label="Receipt actions"
              ref={sheetTriggerRef}
              size="icon"
              variant="ghost"
            />
          }
        >
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </DrawerTrigger>
      </AppBarActions>
      <DrawerContent
        finalFocus={() => {
          if (confirmAfterSheet.current) {
            confirmAfterSheet.current = false;
            setTimeout(() => setConfirmOpen(true), 0);
            return true;
          }
          if (reportAfterSheet.current) {
            reportAfterSheet.current = false;
            reportProblem(sheetTriggerRef.current);
            return true;
          }
          if (!focusForm.current) return true;
          focusForm.current = false;
          // After the sheet has let go of focus and of the page's scroll.
          setTimeout(() => goToEditor(DETAILS), 0);
          return false;
        }}
      >
        <DrawerHeader>
          <DrawerTitle className="truncate">{receipt.merchant ?? "This receipt"}</DrawerTitle>
          <DrawerDescription className="sr-only">
            Choose what to do with this receipt.
          </DrawerDescription>
        </DrawerHeader>
        <DrawerGroup>
          {canEditDetails ? (
            <DrawerAction
              disabled={editing.refreshing}
              onClick={() => {
                setSheetOpen(false);
                focusForm.current = true;
                editing.startEditing(DETAILS, { focus: false });
              }}
            >
              <Pencil aria-hidden="true" />
              Edit details
            </DrawerAction>
          ) : null}
          {canRetry ? (
            <DrawerAction disabled={retrying} onClick={fromSheet(() => void retry())}>
              {retrying ? (
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              ) : (
                <RotateCw aria-hidden="true" />
              )}
              Try again
            </DrawerAction>
          ) : null}
          {completed ? (
            <>
              <DrawerAction onClick={fromSheet(() => exportReceipt(receipt))}>
                <Download aria-hidden="true" />
                Export CSV
              </DrawerAction>
            </>
          ) : null}
          <DrawerAction
            onClick={() => {
              reportAfterSheet.current = true;
              setSheetOpen(false);
            }}
          >
            <LifeBuoy aria-hidden="true" />
            Report a problem
          </DrawerAction>
        </DrawerGroup>
        {canEdit ? (
          <DrawerGroup>
            <DrawerAction
              destructive
              onClick={() => {
                confirmAfterSheet.current = true;
                setSheetOpen(false);
              }}
            >
              <Trash2 aria-hidden="true" />
              Delete receipt
            </DrawerAction>
          </DrawerGroup>
        ) : null}
      </DrawerContent>
    </Drawer>
  );

  const reportItem = (
    <DropdownMenuItem onClick={() => reportProblem(menuTriggerRef.current)}>
      <LifeBuoy aria-hidden="true" />
      Report a problem
    </DropdownMenuItem>
  );
  const deleteItem = (
    <DropdownMenuItem onClick={() => setConfirmOpen(true)} variant="destructive">
      <Trash2 aria-hidden="true" />
      Delete receipt
    </DropdownMenuItem>
  );
  const moreTrigger = (
    <DropdownMenuTrigger
      render={
        <Button aria-label="More actions" ref={menuTriggerRef} size="icon" variant="outline" />
      }
    >
      <MoreHorizontal aria-hidden="true" />
    </DropdownMenuTrigger>
  );

  if (!completed) {
    return (
      <div className="flex gap-2 max-md:hidden">
        {canEdit ? (
          <Button onClick={() => setConfirmOpen(true)} variant="outline">
            <Trash2 aria-hidden="true" />
            Delete
          </Button>
        ) : null}
        {sheet}
        <DropdownMenu>
          {moreTrigger}
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>{reportItem}</DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {dialog}
      </div>
    );
  }

  return (
    <div className="flex gap-2 max-md:hidden">
      <ExportButton receipt={receipt} />
      {sheet}
      <DropdownMenu>
        {moreTrigger}
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuGroup>{reportItem}</DropdownMenuGroup>
          {canEdit ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>{deleteItem}</DropdownMenuGroup>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </div>
  );
}

/** A card with its Edit button in the corner. */
function EditableCard({
  id,
  label,
  onEdit,
  disabled,
  children,
}: {
  id: string;
  label: string;
  onEdit: (() => void) | null;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (!onEdit) return children;
  return (
    <div className="relative">
      {children}
      <Button
        aria-label={label}
        className="absolute top-3 right-3"
        disabled={disabled}
        id={id}
        onClick={onEdit}
        size="sm"
        variant="outline"
      >
        <Pencil aria-hidden="true" />
        Edit
      </Button>
    </div>
  );
}

/**
 * Editing swaps the Details and Line items cards for the form, so the photo stays beside what is being
 * corrected; either card's Edit, the checks card's "Correct details" and the phone sheet open the same form.
 */
export function ReceiptWorkspace({
  receipt,
  canEdit,
  whoCanEdit,
  checks,
  image,
  details,
  items,
  footer,
}: {
  receipt: ReceiptWithItems;
  canEdit: boolean;
  /** Shown to a viewer who can't edit, in place of the controls they don't get. */
  whoCanEdit: string;
  /** Plain-words reasons to check this receipt; empty when there are none. */
  checks: string[];
  image: React.ReactNode;
  details: React.ReactNode;
  items: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { editing, refreshing, refresh, startEditing, stop } = useEditing();
  const { needsReview, corrected } = useReview();
  // "Load the latest" starts the form over, but only once the newer receipt is here: until then what was typed stays.
  // This is the version the form has; the page may have loaded a newer one already.
  const [replacing, setReplacing] = useState<string | null>(null);
  const [form, setForm] = useState(0);
  if (replacing !== null && !refreshing) {
    setReplacing(null);
    if (new Date(receipt.updatedAt).toISOString() !== replacing) setForm(form + 1);
  }
  useEffect(() => {
    if (form > 0) goToEditor({ focus: EDITOR_TITLE_ID, top: EDITOR_ID });
  }, [form]);

  function close() {
    stop();
    setReplacing(null);
    setForm(0);
  }

  /** Closes the form and puts focus back on a button that opens it. */
  function cancel() {
    const back = editing?.top === LINES_ID || editing?.line ? EDIT_LINES_ID : EDIT_DETAILS_ID;
    close();
    requestAnimationFrame(() => document.getElementById(back)?.focus());
  }

  return (
    <>
      {canEdit ? null : (
        <p className="mb-6 flex items-start gap-2 text-sm text-muted-foreground">
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {whoCanEdit}
        </p>
      )}
      {receipt.reviewReasons.includes("possible_duplicate") ? (
        <DuplicateNotice
          canEdit={canEdit}
          duplicateOf={receipt.duplicateOf ?? null}
          primary={needsReview && checks.length === 0 && !editing}
          receiptId={receipt.id}
        />
      ) : null}
      <ReceiptChecks
        canEdit={canEdit}
        checks={checks}
        likely={likelyAnswer(receipt.reviewReasons)}
        onCorrect={
          editing ? undefined : () => startEditing(startAt(firstToCorrect(receipt), receipt))
        }
        busy={refreshing}
      />
      <ExportButton className="mb-6 w-full md:hidden" receipt={receipt} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {image}
        <div className="flex min-w-0 flex-col gap-5">
          {editing && canEdit ? (
            <ReceiptEditor
              key={form}
              onCancel={cancel}
              onLoadLatest={(version) => {
                setReplacing(version);
                refresh();
              }}
              onSaved={(next) => {
                close();
                corrected(next);
                refresh();
              }}
              receipt={receipt}
              refreshing={refreshing}
              startLine={form === 0 ? editing.line : undefined}
            />
          ) : (
            <>
              <EditableCard
                disabled={refreshing}
                id={EDIT_DETAILS_ID}
                label="Edit details"
                onEdit={canEdit ? () => startEditing(DETAILS) : null}
              >
                {details}
              </EditableCard>
              <EditableCard
                disabled={refreshing}
                id={EDIT_LINES_ID}
                label="Edit line items"
                onEdit={canEdit ? () => startEditing(linesStart(receipt)) : null}
              >
                {items}
              </EditableCard>
            </>
          )}
          {footer}
        </div>
      </div>
    </>
  );
}
