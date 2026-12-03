"use client";

import { Button, type ButtonProps } from "@receipt-ocr/ui/components/button";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Loader2, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Re-runs extraction on the stored image (POST /api/receipts/<id>/retry). */
export function useRetryReceipt(receiptId: string) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function retry() {
    setPending(true);
    try {
      const res = await fetch(`/api/receipts/${receiptId}/retry`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        notify.error("Couldn't retry the scan", {
          description: body?.error ?? "Try again in a moment.",
          id: `retry-${receiptId}`,
        });
        return;
      }
      router.refresh();
    } catch {
      notify.error("Couldn't retry the scan", {
        description: "Check your connection and try again.",
        id: `retry-${receiptId}`,
      });
    } finally {
      setPending(false);
    }
  }

  return { retry, pending };
}

export function RetryReceiptButton({
  receiptId,
  label = "Try again",
  ...props
}: { receiptId: string; label?: string } & Omit<ButtonProps, "onClick" | "children">) {
  const { retry, pending } = useRetryReceipt(receiptId);

  return (
    <Button disabled={pending} onClick={retry} {...props}>
      {pending ? (
        <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      ) : (
        <RotateCw aria-hidden="true" />
      )}
      {label}
    </Button>
  );
}
