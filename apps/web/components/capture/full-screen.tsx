"use client";

import { Dialog, DialogContent, DialogTitle } from "@receipt-ocr/ui/components/dialog";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { useCallback, useEffect, useRef, type ComponentProps, type ReactNode } from "react";

/**
 * A modal that covers the whole screen like a native camera or editor: focus trap, Escape and
 * scroll lock come from the dialog; padding keeps controls clear of notches and home bars.
 *
 * It fades in over 150 ms, opacity only, so it can open over another full-screen sheet.
 * `onShown` runs once the sheet is opaque: when the fade has finished, 250 ms after opening if it
 * hasn't by then (the rest of the fade is skipped), and at once when the user prefers reduced
 * motion, where there is no fade.
 */
export function FullScreen({
  open,
  onClose,
  title,
  children,
  className,
  initialFocus,
  inert,
  onShown,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  initialFocus?: ComponentProps<typeof DialogContent>["initialFocus"];
  /** Not interactive, for a sheet that is about to be covered. */
  inert?: boolean;
  onShown?: () => void;
}) {
  const shown = useRef(onShown);
  useEffect(() => {
    shown.current = onShown;
  });
  const popup = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  // One call per time the sheet opens, whichever of the three triggers comes first.
  const announce = useCallback(() => {
    if (done.current) return;
    done.current = true;
    shown.current?.();
  }, []);
  useEffect(() => {
    if (!open) {
      done.current = false;
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      announce();
      return;
    }
    const timer = window.setTimeout(() => {
      // On a slow phone the fade starts late and is still see-through here, and `onShown` may
      // remove the sheet underneath.
      for (const fade of popup.current?.getAnimations() ?? []) fade.finish();
      announce();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [open, announce]);
  return (
    <Dialog
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => next && announce()}
      open={open}
    >
      <DialogContent
        className={cn(
          "top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 ring-0 sm:max-w-none",
          "pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]",
          "duration-150 ease-out data-open:zoom-in-100 data-closed:zoom-out-100 motion-reduce:animate-none",
          className,
        )}
        initialFocus={initialFocus}
        inert={inert}
        phoneSheet={false}
        ref={popup}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
