"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@receipt-ocr/ui/components/alert-dialog";
import { Button } from "@receipt-ocr/ui/components/button";
import { Input } from "@receipt-ocr/ui/components/input";
import { Label } from "@receipt-ocr/ui/components/label";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  /** Name the target and the consequence. */
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** When set, the confirm button stays disabled until this text is typed (`confirmTextMatches`). */
  confirmText?: string;
  /**
   * Gets `confirmText` once it was typed (empty without it), so the server can
   * check it too. Rejecting (or returning an error string) keeps the dialog open.
   */
  onConfirm: (typed: string) => Promise<string | void> | string | void;
  /**
   * Where focus goes after a successful confirm, such as the notice it produced; use it when
   * the trigger goes away. Cancelling still returns focus to the trigger.
   */
  focusAfterConfirm?: React.RefObject<HTMLElement | null>;
};

/**
 * The text as someone would retype it from the screen: accents and spaces in one form, straight
 * quotes (phone keyboards type curly ones), and no characters that draw nothing.
 */
const typeable = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/[‘’\u02bc]/g, "'")
    .replace(/[“”]/g, '"')
    .trim();

export const confirmTextMatches = (typed: string, confirmText: string) =>
  typeable(typed) === typeable(confirmText);

/**
 * Confirmation for destructive or privileged actions. Focus starts on Cancel
 * so Enter never confirms by accident, or on the text to type; Escape and focus
 * return come from the Base UI AlertDialog.
 */
function ConfirmDialog({
  open,
  onOpenChange,
  confirmText,
  focusAfterConfirm,
  ...rest
}: ConfirmDialogProps) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  // Read only by the close guard below, so a ref is enough.
  const pendingRef = React.useRef(false);
  const confirmedRef = React.useRef(false);

  function initialFocus() {
    if (confirmText === undefined) return cancelRef.current;
    const popup = popupRef.current;
    const overflows = popup !== null && popup.scrollHeight > popup.clientHeight;
    // Focusing the field opens a phone's keyboard, or scrolls a dialog that doesn't fit, and hides
    // what is about to happen. Start at the top there.
    const fromTop = overflows || window.matchMedia("(pointer: coarse)").matches;
    return fromTop ? titleRef.current : inputRef.current;
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pendingRef.current && onOpenChange(next)}>
      <AlertDialogContent
        finalFocus={() => {
          const target = confirmedRef.current ? focusAfterConfirm?.current : null;
          if (!target) return true;
          // Returned to Base UI, it would give focus to the first link inside the target instead.
          queueMicrotask(() => target.focus({ preventScroll: true }));
          return false;
        }}
        initialFocus={initialFocus}
        ref={popupRef}
      >
        {/* Mounts only while open, so typed text, errors and pending reset on every open. */}
        <ConfirmBody
          {...rest}
          cancelRef={cancelRef}
          confirmText={confirmText}
          confirmedRef={confirmedRef}
          inputRef={inputRef}
          onClose={() => onOpenChange(false)}
          pendingRef={pendingRef}
          titleRef={titleRef}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

type ConfirmBodyProps = Omit<ConfirmDialogProps, "open" | "onOpenChange" | "focusAfterConfirm"> & {
  cancelRef: React.RefObject<HTMLButtonElement | null>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  pendingRef: React.RefObject<boolean>;
  confirmedRef: React.RefObject<boolean>;
  onClose: () => void;
};

function ConfirmBody({
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
  confirmText,
  onConfirm,
  cancelRef,
  inputRef,
  titleRef,
  pendingRef,
  confirmedRef,
  onClose,
}: ConfirmBodyProps) {
  const inputId = React.useId();
  const [typed, setTyped] = React.useState("");
  const [pending, setPendingState] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Unmounting ends any in-flight confirm, so the close guard must not stay locked.
  React.useEffect(() => {
    confirmedRef.current = false;
    return () => {
      pendingRef.current = false;
    };
  }, [pendingRef, confirmedRef]);

  const setPending = (value: boolean) => {
    pendingRef.current = value;
    setPendingState(value);
  };

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const result = await onConfirm(confirmText ?? "");
      if (typeof result === "string") {
        setError(result);
        setPending(false);
        return;
      }
      pendingRef.current = false;
      confirmedRef.current = true;
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Try again.");
      setPending(false);
    }
  }

  const blocked = confirmText !== undefined && !confirmTextMatches(typed, confirmText);

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="outline-none" ref={titleRef} tabIndex={-1}>
          {title}
        </AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>
      {confirmText !== undefined ? (
        <div className="flex flex-col gap-2">
          <Label className="block text-xs leading-5 text-muted-foreground" htmlFor={inputId}>
            Type{" "}
            <span className="font-mono break-all whitespace-pre-wrap text-foreground">
              {confirmText}
            </span>{" "}
            to confirm
          </Label>
          <Input
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            id={inputId}
            onChange={(event) => setTyped(event.target.value)}
            ref={inputRef}
            spellCheck={false}
            value={typed}
          />
        </div>
      ) : null}
      {error ? (
        <p className="text-center text-sm text-balance text-destructive sm:text-left" role="alert">
          {error}
        </p>
      ) : null}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending} ref={cancelRef}>
          {cancelLabel}
        </AlertDialogCancel>
        <Button
          disabled={pending || blocked}
          onClick={confirm}
          variant={destructive ? "destructive" : "default"}
        >
          {pending ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : null}
          {confirmLabel}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export { ConfirmDialog, type ConfirmDialogProps };
