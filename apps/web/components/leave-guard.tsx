"use client";

import { ConfirmDialog, type ConfirmDialogProps } from "@receipt-ocr/ui/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { pageLinkClicked } from "@/lib/use-online";

type Action = "sign-out" | "switch-workspace";

/** What would leave the page: a link to another one, or an action elsewhere in the app. */
export type Leaving = "link" | Action;

type Held =
  { kind: "link"; link: HTMLAnchorElement } | { kind: Action; answer: (go: boolean) => void };

let asker: ((action: Action) => Promise<boolean>) | null = null;

/**
 * Asks before an action that takes the page away while it holds work that would be lost. True when nothing is held or
 * the user chose to go on.
 */
export function confirmLeave(action: Action): Promise<boolean> {
  return asker ? asker(action) : Promise.resolve(true);
}

/**
 * Asks before the page is left with work on it. While `holding`, a tap on a link to another page, sign-out or a
 * workspace switch opens the dialog (`survivesSwitch`: the work isn't lost by a switch, so don't ask); while `guardUnload`, closing or reloading the tab gets the browser's own prompt. One at a time on a
 * page. Browser back is not held: the App Router has already moved to the previous entry when `popstate` fires, and
 * holding it would mean pushing extra history entries under the router.
 */
export function LeaveGuard({
  holding,
  guardUnload = holding,
  survivesSwitch = false,
  dialog,
}: {
  holding: boolean;
  guardUnload?: boolean;
  survivesSwitch?: boolean;
  dialog: (
    leaving: Leaving,
  ) => Pick<ConfirmDialogProps, "title" | "description" | "confirmLabel" | "cancelLabel">;
}) {
  const router = useRouter();
  const [held, setHeldState] = useState<Held | null>(null);
  // The dialog closes through both onConfirm and onOpenChange; the ref makes the second a no-op.
  const heldRef = useRef<Held | null>(null);
  const setHeld = (next: Held | null) => {
    heldRef.current = next;
    setHeldState(next);
  };
  const letThrough = useRef(false);

  useEffect(() => {
    if (!guardUnload) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older Chromium and Safari show the prompt only when returnValue is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guardUnload]);

  useEffect(() => {
    if (!holding) return;
    const hold = (event: MouseEvent) => {
      const link = letThrough.current ? null : pageLinkClicked(event);
      // An upgrade link opens its dialog on this page instead of following its href.
      if (!link || link.getAttribute("aria-haspopup") === "dialog") return;
      event.preventDefault();
      setHeld({ kind: "link", link });
    };
    asker = (kind) =>
      kind === "switch-workspace" && survivesSwitch
        ? Promise.resolve(true)
        : new Promise((answer) => setHeld({ kind, answer }));
    document.addEventListener("click", hold, true);
    return () => {
      asker = null;
      document.removeEventListener("click", hold, true);
    };
  }, [holding, survivesSwitch]);

  function settle(go: boolean) {
    const current = heldRef.current;
    if (!current) return;
    setHeld(null);
    if (current.kind !== "link") return current.answer(go);
    if (!go) return;
    const { link } = current;
    if (link.isConnected) {
      // Clicked again rather than pushed, so the link keeps its own behaviour (the app bar's Back steps back).
      letThrough.current = true;
      link.click();
      letThrough.current = false;
    } else {
      const url = new URL(link.href);
      router.push(url.pathname + url.search + url.hash);
    }
  }

  // Nothing is left to lose while the dialog was open, so carry on.
  const released = useEffectEvent(() => settle(true));
  useEffect(() => {
    if (!holding) released();
  }, [holding]);
  // An action still waiting on the dialog when the page goes away must not hang.
  useEffect(
    () => () => {
      const current = heldRef.current;
      if (current && current.kind !== "link") current.answer(false);
    },
    [],
  );

  return (
    <ConfirmDialog
      {...dialog(held?.kind ?? "link")}
      destructive
      onConfirm={() => settle(true)}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      open={held !== null && holding}
    />
  );
}
