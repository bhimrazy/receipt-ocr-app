"use client";

import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { pageLinkClicked } from "@/lib/use-online";

type Held = { kind: "link"; href: string } | { kind: "sign-out"; answer: (go: boolean) => void };

let asker: (() => Promise<boolean>) | null = null;

/**
 * Asks before an action that leaves the app (sign-out) while the upload panel holds receipts that
 * would be dropped. True when nothing is held or the user chose to go on.
 */
export function confirmLeave(): Promise<boolean> {
  return asker ? asker() : Promise.resolve(true);
}

/**
 * The upload queue lives in the panel, so leaving the page drops what hasn't been sent. While
 * `dropping` is above zero, a tap on a link to another page, or sign-out, asks first; while
 * anything is waiting or uploading, closing or reloading the tab asks too (an unload also aborts
 * the requests in flight, which in-app navigation lets finish). Browser back is not held: the App
 * Router has already moved to the previous entry when `popstate` fires, and holding it would mean
 * pushing extra history entries under the router.
 */
export function UploadLeaveGuard({
  dropping,
  uploading,
}: {
  dropping: number;
  uploading: boolean;
}) {
  const router = useRouter();
  const [held, setHeldState] = useState<Held | null>(null);
  // The dialog closes through both onConfirm and onOpenChange; the ref makes the second a no-op.
  const heldRef = useRef<Held | null>(null);
  const setHeld = (next: Held | null) => {
    heldRef.current = next;
    setHeldState(next);
  };
  const guardUnload = dropping > 0 || uploading;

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

  const holding = dropping > 0;
  useEffect(() => {
    if (!holding) return;
    const hold = (event: MouseEvent) => {
      const link = pageLinkClicked(event);
      if (!link) return;
      event.preventDefault();
      const url = new URL(link.href);
      setHeld({ kind: "link", href: url.pathname + url.search + url.hash });
    };
    asker = () => new Promise((answer) => setHeld({ kind: "sign-out", answer }));
    document.addEventListener("click", hold, true);
    return () => {
      asker = null;
      document.removeEventListener("click", hold, true);
    };
  }, [holding]);

  function settle(go: boolean) {
    const current = heldRef.current;
    if (!current) return;
    setHeld(null);
    if (current.kind === "sign-out") current.answer(go);
    else if (go) router.push(current.href);
  }

  // The queue drained while the dialog was open: nothing is left to drop, so carry on.
  const drained = useEffectEvent(() => settle(true));
  useEffect(() => {
    if (!holding) drained();
  }, [holding]);
  // A sign-out still waiting on the dialog when the panel goes away must not hang.
  useEffect(
    () => () => {
      const current = heldRef.current;
      if (current?.kind === "sign-out") current.answer(false);
    },
    [],
  );

  const receipts = `${dropping} ${dropping === 1 ? "receipt" : "receipts"}`;
  const signingOut = held?.kind === "sign-out";

  return (
    <ConfirmDialog
      cancelLabel="Stay on this page"
      confirmLabel={signingOut ? "Sign out" : "Leave"}
      description={`${dropping === 1 ? "It hasn't" : "They haven't"} been uploaded yet, so ${signingOut ? "signing out" : "leaving this page"} removes ${dropping === 1 ? "it" : "them"} from the list. Uploads already in progress finish.`}
      destructive
      onConfirm={() => settle(true)}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      open={held !== null && holding}
      title={signingOut ? `Sign out and drop ${receipts}?` : `Leave and drop ${receipts}?`}
    />
  );
}
