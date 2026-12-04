"use client";

import { FIRST_VISIT_SIZE_COPY } from "@receipt-ocr/ocr-local";
import { Button } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Camera, Image as ImageIcon, ReceiptText, ScanLine, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SIGN_UP_HREF } from "@/lib/receipt-to-csv/view";

const FORMATS = "JPG, PNG or WebP photo";

/** A note the idle picker shows in place of its formats line: after a PDF or other file was picked. */
export type PickerNote = "formats";

/**
 * The idle tool. Touch devices get "Take a photo" and "Choose a photo"; a fine pointer gets a drop
 * zone that is one tab stop. Both are rendered and CSS shows one, so there is no layout shift once
 * the page hydrates. The file inputs live in the tool, which keeps them across states.
 */
export function PhotoPicker({
  note,
  onChoose,
  onCamera,
  onDrop,
  onSample,
}: {
  note: PickerNote | null;
  onChoose: () => void;
  onCamera: () => void;
  onDrop: (files: FileList) => void;
  onSample: () => void;
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <div className="hidden flex-col gap-3 pointer-coarse:flex">
        <Button className="w-full" data-picker-primary onClick={onCamera} size="lg">
          <Camera aria-hidden />
          Take a photo
        </Button>
        <Button className="w-full" onClick={onChoose} size="lg" variant="outline">
          <ImageIcon aria-hidden />
          Choose a photo
        </Button>
      </div>

      <div
        aria-describedby="rtc-formats"
        aria-label="Choose a receipt photo, or drop one here"
        className={cn(
          "flex min-h-[12.5rem] cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-input px-4 py-6 text-center outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card pointer-coarse:hidden",
          dragging && "border-primary bg-primary/5",
        )}
        data-picker-primary
        onClick={onChoose}
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          onDrop(event.dataTransfer.files);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onChoose();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <span className="flex size-12 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-primary">
          <ScanLine aria-hidden className="size-5" />
        </span>
        <span className="font-medium">Drop a receipt photo here</span>
        {!note && <span className="text-sm text-muted-foreground">{FORMATS}</span>}
        {/* Looks like the primary button; the zone around it is the control. */}
        <span
          aria-hidden
          className="mt-1 inline-flex h-10 items-center justify-center rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground"
        >
          Choose a photo
        </span>
      </div>

      {note ? (
        <p className="text-center text-sm text-pretty" id="rtc-formats" role="status">
          This reader takes photos (JPG, PNG or WebP). A free account also reads PDFs.{" "}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={SIGN_UP_HREF}
            prefetch={false}
          >
            Start free
          </Link>
        </p>
      ) : (
        <p
          className="hidden text-center text-sm text-muted-foreground pointer-coarse:block"
          id="rtc-formats"
        >
          {FORMATS}
        </p>
      )}

      <div className="flex justify-center">
        <Button onClick={onSample} variant="ghost">
          <ReceiptText aria-hidden />
          Try a sample receipt
        </Button>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-border pt-4 text-sm">
        <p className="flex items-start gap-2">
          <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            Reads on this device. Your photo is never uploaded.{" "}
            <a
              className="-my-3.25 inline-block py-3.25 font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href="#privacy"
            >
              How we know
            </a>
          </span>
        </p>
        <p className="pl-6 font-mono text-2xs text-muted-foreground">
          {FIRST_VISIT_SIZE_COPY
            ? `First read downloads the reader once: ${FIRST_VISIT_SIZE_COPY}.`
            : "First read downloads the reader once."}
        </p>
      </div>
    </div>
  );
}
