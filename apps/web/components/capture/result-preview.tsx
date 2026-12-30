"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import type { EditState } from "@/lib/capture/edit-state";
import { FILTER_LABELS, type Filter } from "@/lib/capture/filters";
import { PREVIEW_RENDER, renderPreview } from "@/lib/capture/render";

type Frame = { url: string; filter?: Filter; source: "render" | "upload" | "stand-in" };

/**
 * The receipt as it will upload: rotated, cropped to the corners, with the chosen filter. Once
 * the real upload for this edit is encoded (`upload`), that file is shown; until then, a quick
 * render of the edit, and before that `standIn`. Each new frame is decoded off screen and then
 * swapped in, so the image never blanks or flashes between filters. One instance shows one photo.
 */
export function ResultPreview({
  bitmap,
  edit,
  upload,
  standIn,
  slow,
  onSettled,
  onInspect,
  inspectRef,
}: {
  /** Null while the photo is decoded. */
  bitmap: ImageBitmap | null;
  /** Null until the photo's crop is worked out. */
  edit: EditState | null;
  /** Object URL of the encoded upload for exactly this edit and size, once it exists. */
  upload: string | null;
  /** A small picture of this photo to show until the first frame. */
  standIn: string | null;
  /** The wait is long enough to say so when there is nothing to show. */
  slow: boolean;
  /** A frame of the edit is on screen, or can't be made. */
  onSettled: () => void;
  /** Opens the full-size view. */
  onInspect: () => void;
  inspectRef?: Ref<HTMLButtonElement>;
}) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });

  useEffect(() => {
    if (!edit) return;
    let cancelled = false;
    const filter = edit.filter;
    const show = (url: string, source: Frame["source"]) => {
      const img = new Image();
      img.src = url;
      img
        .decode()
        .catch(() => {})
        .then(() => {
          if (cancelled) return;
          setFrame({ url, filter, source });
          settled.current();
        });
    };
    if (upload) {
      show(upload, "upload");
      return () => {
        cancelled = true;
      };
    }
    if (!bitmap) return;
    // Let the pressed filter paint as selected before the render blocks the main thread.
    const timer = window.setTimeout(() => {
      try {
        // A data URL, so there is no object URL to revoke early.
        show(renderPreview(bitmap, edit, PREVIEW_RENDER, 0.85), "render");
      } catch {
        // Out of canvas memory: keep the last frame.
        settled.current();
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [bitmap, edit, upload]);

  const shown: Frame | null = frame ?? (standIn ? { url: standIn, source: "stand-in" } : null);
  if (!shown) return slow ? <LoadingPhoto /> : null;
  return (
    <div className="relative size-full">
      {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL */}
      <img
        alt={shown.filter ? `Receipt preview, ${FILTER_LABELS[shown.filter]}` : "Receipt preview"}
        className="absolute inset-0 size-full object-contain p-3"
        data-filter={shown.filter}
        data-source={shown.source}
        // The stand-in has to be there in the first paint after a photo switch.
        decoding="sync"
        src={shown.url}
      />
      <button
        aria-label="See it at full size"
        className="absolute inset-0 cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onInspect}
        ref={inspectRef}
        type="button"
      />
    </div>
  );
}

export function LoadingPhoto() {
  return (
    <p className="flex size-full items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
      Loading the photo…
    </p>
  );
}
