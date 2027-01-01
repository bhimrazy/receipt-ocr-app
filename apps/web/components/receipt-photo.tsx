"use client";

import type { ReceiptWithItems } from "@receipt-ocr/core";
import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@receipt-ocr/ui/components/dialog";
import { FileText, ImageIcon } from "lucide-react";
import { fileNoun } from "@/lib/receipt-checks";

/**
 * The photo over the page, for a narrow screen where it is far above the lines being compared with it. A PDF opens in
 * its own tab, because phones don't show one inside a page.
 */
export function ReceiptPhotoButton({
  receipt,
  returnTo,
}: {
  receipt: ReceiptWithItems;
  /** Where focus goes when it closes; null for this button. */
  returnTo: () => HTMLElement | null;
}) {
  if (!receipt.imageUrl) return null;
  if (fileNoun(receipt) === "PDF") {
    return (
      <a
        className={buttonVariants({ className: "lg:hidden", size: "sm", variant: "outline" })}
        href={receipt.imageUrl}
        rel="noopener noreferrer"
        target="_blank"
      >
        <FileText aria-hidden="true" />
        View PDF
      </a>
    );
  }
  return (
    <Dialog>
      <DialogTrigger
        render={<Button className="lg:hidden" size="sm" type="button" variant="outline" />}
      >
        <ImageIcon aria-hidden="true" />
        View photo
      </DialogTrigger>
      <DialogContent
        className="inset-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto overscroll-contain rounded-none border-0 bg-background p-0 sm:max-w-none"
        finalFocus={() => returnTo() ?? true}
        phoneSheet={false}
      >
        <DialogTitle className="sticky top-0 flex min-h-14 shrink-0 items-center border-b border-border bg-background px-4 pt-[env(safe-area-inset-top)] text-sm">
          Photo
        </DialogTitle>
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not optimizable by next/image */}
        <img
          alt={`Photo of the receipt${receipt.merchant ? ` from ${receipt.merchant}` : ""}`}
          className="mx-auto w-full max-w-2xl p-4"
          src={receipt.imageUrl}
        />
      </DialogContent>
    </Dialog>
  );
}
