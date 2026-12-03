"use client";

import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { pageLinkClicked } from "@/lib/use-online";

/**
 * The upload queue lives in the panel, so leaving the page drops what hasn't been sent. While
 * `dropping` is above zero, a tap on a link to another page asks first; while anything is
 * waiting or uploading, closing or reloading the tab asks too (an unload also aborts the
 * requests in flight, which in-app navigation lets finish).
 */
export function UploadLeaveGuard({
  dropping,
  uploading,
}: {
  dropping: number;
  uploading: boolean;
}) {
  const router = useRouter();
  const [held, setHeld] = useState<{ href: string; count: number } | null>(null);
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

  useEffect(() => {
    if (dropping === 0) return;
    const hold = (event: MouseEvent) => {
      const link = pageLinkClicked(event);
      if (!link) return;
      event.preventDefault();
      const url = new URL(link.href);
      setHeld({ href: url.pathname + url.search + url.hash, count: dropping });
    };
    document.addEventListener("click", hold, true);
    return () => document.removeEventListener("click", hold, true);
  }, [dropping]);

  const count = held?.count ?? 0;
  const receipts = `${count} ${count === 1 ? "receipt" : "receipts"}`;

  return (
    <ConfirmDialog
      cancelLabel="Stay on this page"
      confirmLabel="Leave"
      description={`${count === 1 ? "It hasn't" : "They haven't"} been uploaded yet, so leaving this page removes ${count === 1 ? "it" : "them"} from the list. Uploads already in progress finish.`}
      destructive
      onConfirm={() => {
        if (held) router.push(held.href);
      }}
      onOpenChange={(open) => {
        if (!open) setHeld(null);
      }}
      open={held !== null}
      title={`Leave and drop ${receipts}?`}
    />
  );
}
