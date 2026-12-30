"use client";

import { Alert } from "@receipt-ocr/ui/components/alert";
import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@receipt-ocr/ui/components/tooltip";
import { cn } from "@receipt-ocr/ui/lib/utils";
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  CircleAlert,
  Crop,
  Loader2,
  Maximize,
  RotateCw,
  ScanText,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  editFromDetection,
  editKey,
  initialEdit,
  resetToDetected,
  rotateClockwise,
  fullImage,
  startingDetection,
  type EditState,
  type LiveOutline,
} from "@/lib/capture/edit-state";
import { FILTER_LABELS, FILTERS, type Filter } from "@/lib/capture/filters";
import type { CropSource } from "@/lib/capture/crop-outcome";
import { whenIdle } from "@/lib/capture/idle";
import { backgroundAllowed, startBackgroundChecks } from "@/lib/capture/background-check";
import {
  addCheck,
  announcementFor,
  checkToSend,
  photoCheckInfo,
  photoHint,
  shapeKeyOf,
  warnedIssues,
  type Checked,
} from "@/lib/capture/photo-check";
import { openPhoto } from "@/lib/capture/open-photo";
import { detectStillPhoto } from "@/lib/capture/outline-detector";
import { noteOriginal } from "@/lib/capture/note-original";
import { EditFailedError, encodeOptions, preparePhoto } from "@/lib/capture/prepare-photo";
import {
  checkOnBitmap,
  dropRenderCache,
  FULL_RENDER,
  loadForCheck,
  loadImage,
  POSTER_RENDER,
  releaseCanvas,
  renderedSize,
  renderEdit,
  renderPreview,
  THUMB_RENDER,
} from "@/lib/capture/render";
import {
  createUprightChecks,
  sharedDeadline,
  turnEdit,
  turnOf,
  uprightAllowed,
  uprightInfo,
  within,
  type UprightAnswer,
  type UprightChecks,
  type UprightRecord,
} from "@/lib/capture/upright";
import { createLocalOcr } from "@/lib/ocr-local/client";
import { ENCODING, TooLargeError } from "@/lib/upload-encoding";
import {
  attachPhotoCheck,
  attachUpright,
  chosenOption,
  encodeUpload,
  SIZE_IDS,
  uploadPlan,
  type SizeId,
  type UploadPlan,
} from "@/lib/upload-prep";
import {
  adjustState,
  adjustTools,
  AUTO_CROP_ANNOUNCEMENT,
  foundAnnouncement,
  FULL_IMAGE_ANNOUNCEMENT,
  guessOf,
  isUncropped,
  keptCrop,
  TOOK_GUESS_ANNOUNCEMENT,
  tookGuess,
} from "@/lib/capture/adjust-state";
import { CropEditor } from "./crop-editor";
import { FullScreen } from "./full-screen";
import { FullSizeView } from "./full-size-view";
import { LoadingPhoto, ResultPreview } from "./result-preview";
import { formatSize, SIZE_LABELS, SizePicker } from "./size-picker";

type Step = "preview" | "crop";

export type ReviewImage = {
  id: string;
  blob: Blob;
  name: string;
  source?: CropSource;
  /** The outline the camera showed when the photo was taken; null if it showed none. */
  live?: LiveOutline | null;
  /** A small copy of the whole photo (data URL), shown while the photo itself decodes. */
  poster?: string;
  /** Replaces a photo the user retook after a warning. */
  retaken?: boolean;
};

const FILTER_KEY = "receipt-ocr.capture.filter";
const SIZE_KEY = "receipt-ocr.capture.size";

/** A choice saved earlier this session, if it is still one of `allowed`. */
function remembered<T extends string>(key: string, allowed: readonly T[]): T | null {
  try {
    const value = sessionStorage.getItem(key);
    return (allowed as readonly string[]).includes(value ?? "") ? (value as T) : null;
  } catch {
    return null;
  }
}

// One setter per key, so the storage registry test can find each name.
function rememberFilter(filter: Filter) {
  try {
    sessionStorage.setItem(FILTER_KEY, filter);
  } catch {
    // Private mode or blocked storage: the choice just isn't remembered.
  }
}

function rememberSize(size: SizeId) {
  try {
    sessionStorage.setItem(SIZE_KEY, size);
  } catch {
    // As above.
  }
}

const rememberedFilter = () => remembered(FILTER_KEY, FILTERS);

/** Gated by the corner model when it can answer (see `detectStillPhoto`), else the classical detector. */
async function startingEdit(
  bitmap: ImageBitmap,
  live: LiveOutline | null | undefined,
  filter: Filter | null,
): Promise<EditState> {
  const detection = await startingDetection(live, () => detectStillPhoto(bitmap));
  return editFromDetection(detection, filter);
}

/** How long a photo's first crop may take before the sheet says it is working. */
const SLOW_MS = 400;
/**
 * How long a photo that just opened waits for the upright check before its crop frame shows, with
 * the photo as taken. A later answer still turns it, if nobody has touched it yet.
 */
const UPRIGHT_WAIT_MS = 1500;
/** How long Upload waits in all for the checks of photos nobody opened. */
const UPRIGHT_UPLOAD_WAIT_MS = 4000;

/** Wait after the last edit before the full-size render, which blocks the main thread. */
const ENCODE_DELAY_MS = 400;
/** Wait after a crop or turn settles before the photo check reads it. */
const CHECK_DELAY_MS = 300;

const CAP_LABEL = (() => {
  const { value, unit } = formatSize(ENCODING.hardCapBytes);
  return `${value} ${unit}`;
})();

type EncodeFailure = "too-large" | "failed";
/**
 * The real uploads of one photo's edit, one per size option, made from a single full-size
 * render. They are what the preview, the size line and the full-size view show, and what
 * Upload sends.
 */
type Encodes = {
  key: string;
  plan: UploadPlan;
  files: Partial<Record<SizeId, File>>;
  failed: Partial<Record<SizeId, EncodeFailure>>;
};

/** An object URL for `blob` while it is shown, revoked once it is replaced or unmounted. */
function useObjectUrl(blob: Blob | null) {
  const [made, setMade] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // A URL needs revoking, so it is made here rather than during render (Strict Mode safe).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMade({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return made && made.blob === blob ? made.url : null;
}

type Loaded = { id: string; bitmap: ImageBitmap };

/** The small pictures of one photo's crop, by filter; tagged with the crop they show. */
type Thumbs = { key: string; urls: Partial<Record<Filter, string>> };

/** The whole photo, small; undefined when there is no canvas memory for it. */
function wholePicture(bitmap: ImageBitmap) {
  try {
    return renderPreview(bitmap, initialEdit(), POSTER_RENDER, 0.7);
  } catch {
    return undefined;
  }
}

function without<T>(all: Record<string, T>, gone: (id: string) => boolean) {
  return Object.fromEntries(Object.entries(all).filter(([id]) => !gone(id)));
}

const autoCropName = <span className="font-medium text-foreground">Auto crop</span>;

/** The hint under the tools for each state of the Crop step. */
function adjustHint(state: Exclude<ReturnType<typeof adjustState>, "finding">) {
  const choose = (
    <>
      <span className="pointer-fine:hidden">Tap</span>
      <span className="hidden pointer-fine:inline">Choose</span>
    </>
  );
  const keys = (
    <span className="hidden pointer-fine:inline">, or select one and use the arrow keys</span>
  );
  switch (state) {
    case "on-outline":
      return "Drag a corner or side if an edge is off.";
    case "unsure-outline":
      return "This is our best guess. Drag a corner or side to the edge of the receipt.";
    case "full-kept":
      return (
        <>
          Using the whole photo. {choose} {autoCropName} to crop to the receipt again, or drag the
          corners.
        </>
      );
    case "adjusted":
      return <>Drag a corner or side to the edge of the receipt{keys}.</>;
    case "none-found":
      return (
        <>We couldn&apos;t find the receipt&apos;s edges. Drag a corner or side to them{keys}.</>
      );
  }
}

/** One line about the shown photo, with the one thing to do about it. */
function MessageRow({
  icon,
  action,
  calm = false,
  className,
  children,
}: {
  icon?: ReactNode;
  action?: ReactNode;
  /** Nothing is wrong. */
  calm?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-12 items-center gap-2 rounded-lg border py-px pr-1.5 pl-3 md:min-h-17 md:py-2 text-left text-foreground",
        calm ? "border-border" : "border-warning/30 bg-warning/5",
        className,
      )}
    >
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

type HeldBack = "edit" | "too-large";

/**
 * Every photo is checked here before upload. The sheet opens on Preview: the flattened page as it
 * will upload, with a filter. It encodes the real upload, so the picture, the size and the
 * full-size view all show the file that will be sent. Crop, under the picture, opens the
 * corners and turning, and Done comes back. Nothing covers the receipt, and the layout never
 * changes size between actions: the stage is a fixed box, and the photos and Upload are pinned
 * below the part that may scroll.
 */
export default function ReviewSheet({
  images: initial,
  onCancel,
  onUpload,
  onRetake,
  hidden = false,
  onShown,
  alsoReading = [],
  preparing = false,
}: {
  images: ReviewImage[];
  onCancel: () => void;
  onUpload: (files: File[]) => void;
  /** Reopens the camera to replace the photo with this id; offered for in-app camera photos. */
  onRetake?: (id: string) => void;
  /** The camera is open over the sheet: the sheet closes but keeps every photo's edits. */
  hidden?: boolean;
  /** The sheet has finished fading in; the camera under it can go. */
  onShown?: () => void;
  /** Names of PDFs picked with these photos; they upload in the same batch. */
  alsoReading?: string[];
  /** A PDF is still being prepared, so the batch isn't complete yet. */
  preparing?: boolean;
}) {
  const [images, setImages] = useState(initial);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<Step>("preview");
  const [edits, setEdits] = useState<Record<string, EditState>>({});
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  // A photo's last encode stays until the next one lands; its key says which edit it is of.
  const [encodes, setEncodes] = useState<Record<string, Encodes>>({});
  // Photos that couldn't be sent; held back until the edit changes or Upload succeeds.
  const [heldBack, setHeldBack] = useState<Record<string, HeldBack>>({});
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Kept after another photo is shown: they are the photo's picture in the strip.
  const [thumbs, setThumbs] = useState<Record<string, Thumbs>>({});
  // Whole-photo pictures of photos that came without a camera poster.
  const [posters, setPosters] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Checked>>({});
  const [announcement, setAnnouncement] = useState("");
  // What detection found and what the tools did; apart from the photo warning above.
  const [status, setStatus] = useState("");
  const announced = useRef<Record<string, string>>({});
  const shownId = useRef<string | undefined>(undefined);
  const checksRef = useRef(checks);
  const editsRef = useRef<Record<string, EditState>>({});
  const postersRef = useRef(posters);
  const faded = useRef(new Set<string>());
  // Keyed by blob, so a retaken photo (same id, new blob) starts over.
  const uprightRef = useRef<{ checks: UprightChecks; dispose: () => void } | null>(null);
  const uprightRecords = useRef(new WeakMap<Blob, UprightRecord>());
  const startEdits = useRef(new WeakMap<Blob, EditState>());
  // Upload has read the edits: a turn found now would not reach the file.
  const sending = useRef(false);
  useEffect(() => {
    checksRef.current = checks;
    editsRef.current = edits;
    postersRef.current = posters;
  });

  // A photo the parent replaced under the same id (Retake): forget everything about the old one.
  useEffect(() => {
    const changed = initial.filter((next) =>
      images.some((o) => o.id === next.id && o.blob !== next.blob),
    );
    if (changed.length === 0) return;
    const ids = new Set(changed.map((c) => c.id));
    const drop = <T,>(all: Record<string, T>) => without(all, (id) => ids.has(id));
    /* eslint-disable react-hooks/set-state-in-effect */
    setImages((all) => all.map((o) => changed.find((c) => c.id === o.id) ?? o));
    setEdits(drop);
    setChecks(drop);
    for (const id of ids) delete announced.current[id];
    setAnnouncement("");
    setEncodes(drop);
    setThumbs(drop);
    setPosters(drop);
    setFailed(drop);
    setHeldBack(drop);
    setLoaded((l) => (l && ids.has(l.id) ? null : l));
    setSettling(null);
    setFullSize(false);
    setStep("preview");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [initial, images]);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // One upload size for the batch, remembered for the session like the filter.
  const [size, setSize] = useState<SizeId>(() => remembered(SIZE_KEY, SIZE_IDS) ?? "recommended");
  const [sizeOpen, setSizeOpen] = useState(false);
  const [fullSize, setFullSize] = useState(false);
  const inspectRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLUListElement>(null);
  const cropRef = useRef<HTMLButtonElement>(null);
  const [cropTip, setCropTip] = useState(false);
  // The photo whose crop editor stays up after Done until its preview has a frame to show.
  const [settling, setSettling] = useState<string | null>(null);
  const settled = useCallback(() => setSettling(null), []);
  // The filter every photo of this batch starts with, read once: a pick changes only its own photo,
  // so the pictures in the strip stay true, and the next batch starts with it.
  const [startFilter] = useState(rememberedFilter);
  const pickerRef = useRef<HTMLDivElement>(null);
  const job = useRef<{ token: string; cancel: () => void } | null>(null);

  // Nothing in the batch may change while Upload works from it.
  const locked = working !== null;
  const current = images[Math.min(index, images.length - 1)];
  const edit = current ? edits[current.id] : undefined;
  const bitmap = loaded && current && loaded.id === current.id ? loaded.bitmap : null;
  // Upload waits for the shown photo's edit, so that photo is sent as it was seen.
  const awaitingEdit = current !== undefined && !edit && !failed[current.id];
  const awaitingId = awaitingEdit ? current.id : undefined;
  const [slowFor, setSlowFor] = useState<string | null>(null);
  const slow = awaitingId !== undefined && slowFor === awaitingId;
  useEffect(() => {
    if (!awaitingId) return;
    const timer = window.setTimeout(() => setSlowFor(awaitingId), SLOW_MS);
    return () => {
      window.clearTimeout(timer);
      setSlowFor(null);
    };
  }, [awaitingId]);

  /** The photo's upright check, started on first ask; undefined where it doesn't run. */
  function uprightFor(image: ReviewImage): Promise<UprightAnswer> | undefined {
    if (!uprightRef.current) {
      if (!uprightAllowed()) return undefined;
      const ocr = createLocalOcr();
      uprightRef.current = {
        checks: createUprightChecks({ load: loadForCheck, check: ocr.upright }),
        dispose: ocr.dispose,
      };
    }
    return uprightRef.current.checks.get(image.blob);
  }

  /** The edit a photo opens on: the starting edit, turned upright when the check is sure. */
  function openingEdit(image: ReviewImage, start: EditState, answer?: UprightAnswer) {
    const turn = turnOf(answer);
    startEdits.current.set(image.blob, start);
    uprightRecords.current.set(image.blob, { answer, applied: turn !== 0 });
    return turnEdit(start, turn);
  }

  /** A check that answers after its photo opened turns it, unless the user has changed it. */
  function applyLate(image: ReviewImage, answer: UprightAnswer) {
    const record = uprightRecords.current.get(image.blob);
    if (!record || record.answer) return;
    record.answer = answer;
    const turn = turnOf(answer);
    const start = startEdits.current.get(image.blob);
    if (turn === 0 || !start || sending.current || editsRef.current[image.id] !== start) return;
    record.applied = true;
    setEdits((all) =>
      all[image.id] === start ? { ...all, [image.id]: turnEdit(start, turn) } : all,
    );
  }

  const uprightOf = (image: ReviewImage) => (edit: EditState) =>
    uprightInfo(uprightRecords.current.get(image.blob), edit);
  // The upload sizes, from the shape of the crop alone: known at once, before any encode.
  const measured = useMemo(
    () => (bitmap && edit ? uploadPlan(renderedSize(bitmap, edit, FULL_RENDER)) : null),
    [bitmap, edit],
  );
  const entry = current ? encodes[current.id] : undefined;
  const fresh = entry && edit && entry.key === editKey(edit) ? entry : undefined;
  // A photo already prepared shows its file and sizes at once, before it is decoded again.
  const plan = measured ?? fresh?.plan ?? null;
  const chosen = plan ? chosenOption(plan, size) : null;

  // After the viewer closes, once the preview is no longer inert: focus can't land before that.
  useEffect(() => {
    if (fullSize || !returnFocus.current) return;
    returnFocus.current = false;
    inspectRef.current?.focus();
  }, [fullSize]);

  // Entering Crop, the stage: the next Tab is the first corner. Leaving it, the Crop button and
  // never the primary button, where a second Enter would upload. Not on the first render, where
  // the dialog places focus.
  const focusedStep = useRef(step);
  useEffect(() => {
    if (focusedStep.current === step) return;
    focusedStep.current = step;
    const target = step === "crop" ? stageRef.current : (cropRef.current ?? stageRef.current);
    target?.focus({ preventScroll: true });
  }, [step]);

  // Another step or photo starts from the top of the panel, with its tools in view.
  const currentId = current?.id;
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [step, currentId]);
  useEffect(() => {
    stripRef.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [currentId]);

  // Cleared after a second, so the same message can be said again.
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 1000);
    return () => window.clearTimeout(timer);
  }, [status]);

  // Decode the current image (one at a time: ten 12 MP bitmaps would not fit on a phone).
  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    let bmp: ImageBitmap | null = null;
    openPhoto(
      () => loadImage(current.blob),
      async (decoded) => {
        // Already open once in this sheet: its edit is kept.
        if (editsRef.current[current.id]) return null;
        const pending = uprightFor(current);
        const [start, answer] = await Promise.all([
          startingEdit(decoded, current.live, startFilter),
          pending && within(pending, UPRIGHT_WAIT_MS),
        ]);
        if (cancelled) return null;
        const edit = openingEdit(current, start, answer);
        return { edit, late: answer ? undefined : pending };
      },
      () => cancelled,
      // The photo shows as soon as it is decoded, while detection may still wait for the model.
      (decoded) => {
        bmp = decoded;
        addPoster(current, decoded);
        setLoaded({ id: current.id, bitmap: decoded });
      },
    )
      .then((opened) => {
        const opening = opened?.edit;
        if (!opening) return;
        setEdits((all) => (all[current.id] ? all : { ...all, [current.id]: opening.edit }));
        setStatus(foundAnnouncement(opening.edit));
        if (opening.late) void opening.late.then((late) => applyLate(current, late));
      })
      .catch(() => {
        if (!cancelled) setFailed((all) => ({ ...all, [current.id]: true }));
      });
    return () => {
      cancelled = true;
      if (bmp) {
        dropRenderCache(bmp);
        bmp.close();
        // Else coming straight back would show and encode the closed photo.
        setLoaded((l) => (l?.bitmap === bmp ? null : l));
      }
    };
  }, [current, startFilter]);

  // Asks for every photo's upright check, after the shown one's: one at a time, so a photo nobody
  // opens is ready by Upload. Each is asked once; the worker stops when the sheet closes.
  useEffect(() => {
    if (current) uprightFor(current);
    for (const image of images) uprightFor(image);
    // Reruns when the photos change (a retake), not when another one is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images]);
  useEffect(
    () => () => {
      const running = uprightRef.current;
      uprightRef.current = null;
      // Stop first: a queued check would otherwise open a new worker that nothing closes.
      running?.checks.stop();
      running?.dispose();
    },
    [],
  );

  function addPoster(image: ReviewImage, small: ImageBitmap) {
    if (image.poster || postersRef.current[image.id]) return;
    const url = wholePicture(small);
    if (url) setPosters((all) => ({ ...all, [image.id]: url }));
  }

  // Encodes the real uploads for this edit (preview step only): the chosen size first, then the
  // other options from the same render, so the picker shows real bytes. A new edit, photo or
  // choice cancels the run and starts one for what is missing. Upload encodes what it needs
  // itself, so no run competes with it for the main thread.
  useEffect(() => {
    if (step !== "preview" || !bitmap || !edit || !current || !chosen || working !== null) {
      job.current?.cancel();
      job.current = null;
      return;
    }
    const key = editKey(edit);
    const token = `${current.id}|${key}|${chosen.id}`;
    if (job.current?.token === token) return;
    const entry = encodes[current.id]?.key === key ? encodes[current.id] : undefined;
    const missing = [chosen.id, ...plan!.options.map((o) => o.id)].filter(
      (id, i, all) => all.indexOf(id) === i && !entry?.files[id] && !entry?.failed[id],
    );
    job.current?.cancel();
    job.current = null;
    if (missing.length === 0) return;
    const id = current.id;
    const name = current.name;
    const source = current.source;
    const blob = current.blob;
    let cancelled = false;
    const record = (sizeId: SizeId, result: File | EncodeFailure, made: UploadPlan) =>
      setEncodes((all) => {
        const prev = all[id]?.key === key ? all[id]! : { key, plan: made, files: {}, failed: {} };
        return {
          ...all,
          [id]:
            typeof result === "string"
              ? { ...prev, failed: { ...prev.failed, [sizeId]: result } }
              : { ...prev, files: { ...prev.files, [sizeId]: result } },
        };
      });
    const timer = window.setTimeout(async () => {
      let canvas: HTMLCanvasElement | undefined;
      try {
        canvas = renderEdit(bitmap, edit, FULL_RENDER);
        const made = uploadPlan(canvas);
        for (const sizeId of missing) {
          if (cancelled) return;
          try {
            const file = await encodeUpload(
              canvas,
              name,
              encodeOptions(edit, sizeId, {
                seen: true,
                source,
                upright: uprightInfo(uprightRecords.current.get(blob), edit),
              }),
            );
            if (!cancelled) record(sizeId, file, made);
          } catch (error) {
            if (!cancelled)
              record(sizeId, error instanceof TooLargeError ? "too-large" : "failed", made);
          }
        }
      } catch {
        // Out of canvas memory: Upload tries again, one photo at a time.
        if (!cancelled && plan) for (const sizeId of missing) record(sizeId, "failed", plan);
      } finally {
        if (canvas) releaseCanvas(canvas);
      }
    }, ENCODE_DELAY_MS);
    job.current = {
      token,
      cancel: () => {
        cancelled = true;
        window.clearTimeout(timer);
      },
    };
  }, [step, bitmap, edit, current, chosen, plan, encodes, working]);

  // Stops the encodes when the sheet closes, and an upload still being prepared: leaving the page
  // with the browser's Back must not send photos afterwards.
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      job.current?.cancel();
    };
  }, []);

  // Small previews of each filter on the flattened crop. In the Crop step they wait for the
  // corners to rest; they are then the photo's picture in the strip.
  const shapeKey = edit && current ? shapeKeyOf(current.id, edit) : "";
  useEffect(() => {
    if (!bitmap || !edit || !currentId) return;
    const timer = window.setTimeout(
      () => {
        const next: Partial<Record<Filter, string>> = {};
        try {
          for (const filter of FILTERS) {
            next[filter] = renderPreview(bitmap, { ...edit, filter }, THUMB_RENDER);
          }
        } catch {
          // Out of canvas memory: the buttons still work without their previews.
        }
        setThumbs((all) => ({ ...all, [currentId]: { key: shapeKey, urls: next } }));
      },
      step === "crop" ? CHECK_DELAY_MS : 50,
    );
    return () => window.clearTimeout(timer);
    // Filters only depend on the shape of the crop, not the chosen filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, bitmap, shapeKey]);

  // Checks the photo for blur, darkness and glare once it is shown and after each crop or turn,
  // off the first paint. The result is dropped if the photo or crop has moved on.
  useEffect(() => {
    if (!bitmap || !edit || !current) return;
    const id = current.id;
    const key = shapeKey;
    let cancelIdle = () => {};
    const timer = window.setTimeout(() => {
      cancelIdle = whenIdle(() => {
        try {
          const started = performance.now();
          const check = checkOnBitmap(bitmap, edit);
          const info = photoCheckInfo(check, performance.now() - started, current.retaken);
          setChecks((all) => ({ ...all, [id]: { key, check, info } }));
        } catch {
          // Out of canvas memory or a closed bitmap: the photo goes without a check, and a
          // result for an earlier crop must not stay on screen.
          setChecks((all) => {
            const rest = { ...all };
            delete rest[id];
            return rest;
          });
        }
      });
    }, CHECK_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      cancelIdle();
    };
    // The check depends on the crop and turn, not the filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bitmap, shapeKey]);

  // Checks the other photos once the shown one is done, so the batch strip can mark them before
  // they are opened. One at a time in idle time, each from a small decode closed at once, so at
  // most one extra bitmap exists; the run stops when the sheet closes or the photos change. The
  // result is keyed like any check; when the photo is opened it is checked again at full size.
  const shownChecked = current ? current.id in checks : false;
  const mayCheckOthers = backgroundAllowed({ shownChecked, working, hidden });
  useEffect(() => {
    if (!mayCheckOthers) return;
    return startBackgroundChecks({
      photos: images,
      skipId: current?.id,
      hasCheck: (id) => id in checksRef.current,
      whenIdle,
      load: (image) => loadForCheck(image.blob),
      check: async (image, small) => {
        // The crop the user already made, if any: the key then matches the real one.
        const smallEdit =
          editsRef.current[image.id] ??
          turnEdit(
            await startingEdit(small, image.live, startFilter),
            turnOf(uprightRef.current?.checks.peek(image.blob)),
          );
        const key = shapeKeyOf(image.id, smallEdit);
        // Before the check, which throws for a photo it can't read.
        addPoster(image, small);
        try {
          const url = renderPreview(small, smallEdit, THUMB_RENDER);
          setThumbs((all) =>
            all[image.id]?.key === key
              ? all
              : { ...all, [image.id]: { key, urls: { [smallEdit.filter]: url } } },
          );
        } finally {
          dropRenderCache(small);
        }
        const started = performance.now();
        const check = checkOnBitmap(small, smallEdit);
        const info = photoCheckInfo(check, performance.now() - started, image.retaken);
        const uncropped = isUncropped(smallEdit);
        setChecks((all) =>
          addCheck(all, image.id, { key, check, info, background: true, uncropped }),
        );
      },
    });
    // Reruns when the photos change (a retake) or work starts or ends, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mayCheckOthers, images]);

  const chosenFile = fresh && chosen ? (fresh.files[chosen.id] ?? null) : null;
  const chosenFailure = fresh && chosen ? fresh.failed[chosen.id] : undefined;
  const uploadUrl = useObjectUrl(chosenFile);

  // Brings the picker into view on a short phone, where it would open below the fold.
  useEffect(() => {
    if (sizeOpen) pickerRef.current?.scrollIntoView({ block: "nearest" });
  }, [sizeOpen]);

  function chooseSize(next: SizeId) {
    rememberSize(next);
    setSize(next);
  }

  function update(next: EditState) {
    if (!current) return;
    setEdits((all) => ({ ...all, [current.id]: next }));
    if (edit && editKey(edit) === editKey(next)) return;
    const id = current.id;
    setHeldBack((all) => {
      if (!all[id]) return all;
      const rest = { ...all };
      delete rest[id];
      return rest;
    });
  }

  function chooseFilter(filter: Filter) {
    if (!edit) return;
    rememberFilter(filter);
    update({ ...edit, filter });
  }

  function remove() {
    if (!current) return;
    const rest = images.filter((image) => image.id !== current.id);
    if (rest.length === 0) return onCancel();
    setImages(rest);
    setIndex((i) => Math.min(i, rest.length - 1));
  }

  function closeFullSize() {
    setFullSize(false);
    returnFocus.current = true;
  }

  function openCrop() {
    setCropTip(false);
    setSettling(null);
    setStep("crop");
  }

  /** Back to Preview, keeping the crop. The editor stays up until the new preview can show. */
  function closeCrop() {
    if (current && bitmap) setSettling(current.id);
    setStep("preview");
  }

  /**
   * Back one step, then close: the header arrow and Escape do the same. The sheet stays while an
   * upload is being prepared, which works from the photos and edits as they were at the tap.
   */
  function back() {
    // Escape closes an open tooltip first, wherever focus is.
    if (cropTip) setCropTip(false);
    else if (fullSize) closeFullSize();
    else if (step === "crop") closeCrop();
    else if (!locked) setConfirmClose(true);
  }

  /**
   * Encodes every photo, reusing the preview's encode where nothing changed. A photo whose edit
   * can't be encoded is never swapped for the original, and one still over the hard cap is never
   * sent: the sheet stays open on it with an error, and nothing is sent until it is fixed or
   * deleted.
   */
  async function upload() {
    const files: File[] = [];
    const held: Record<string, HeldBack> = {};
    job.current?.cancel();
    job.current = null;
    setUploadError(null);
    sending.current = true;
    const waitForUpright = sharedDeadline(UPRIGHT_UPLOAD_WAIT_MS);
    try {
      for (const [i, image] of images.entries()) {
        if (closed.current) return;
        setWorking(`Preparing ${i + 1} of ${images.length}…`);
        const saved = edits[image.id];
        const ready = encodes[image.id];
        const photoCheck = checkToSend(checks[image.id], image.id, saved);
        if (saved && ready?.key === editKey(saved)) {
          const file = ready.files[chosenOption(ready.plan, size).id];
          if (file) {
            if (photoCheck) attachPhotoCheck(file, photoCheck);
            const upright = uprightOf(image)(saved);
            if (upright) attachUpright(file, upright);
            noteOriginal(file, image.blob, saved, true);
            files.push(file);
            continue;
          }
        }
        try {
          files.push(
            await preparePhoto(
              { ...image, photoCheck, upright: uprightOf(image) },
              saved,
              async (bitmap) => {
                const pending = uprightFor(image);
                const [start, answer] = await Promise.all([
                  startingEdit(bitmap, image.live, startFilter),
                  pending && waitForUpright(pending),
                ]);
                return pending ? openingEdit(image, start, answer) : start;
              },
              size,
            ),
          );
        } catch (error) {
          if (error instanceof TooLargeError) held[image.id] = "too-large";
          else if (error instanceof EditFailedError) held[image.id] = "edit";
          else throw error;
        }
      }
    } finally {
      sending.current = false;
      setWorking(null);
    }
    if (closed.current) return;
    const heldIds = images.filter((image) => image.id in held).map((image) => image.id);
    if (heldIds.length > 0) {
      setHeldBack(held);
      setIndex(images.findIndex((image) => image.id === heldIds[0]));
      return;
    }
    onUpload(files);
  }

  function send() {
    upload().catch(() => {
      setWorking(null);
      setUploadError("The photos couldn't be prepared. Nothing was uploaded. Try again.");
    });
  }

  function primary() {
    if (step === "crop") {
      // Without an edit there was no crop to agree to yet.
      if (edit) update({ ...(guess ? resetToDetected(edit) : edit), settled: true });
      closeCrop();
    } else send();
  }

  const count = images.length;
  const total = count + alsoReading.length;
  const position = Math.min(index, count - 1) + 1;
  const cropping = step === "crop";
  const held = current ? heldBack[current.id] : undefined;
  const shownFilter = edit?.filter ?? startFilter;
  // Same photo, new crop: the old tiles stay until the new ones are drawn.
  const filterThumbs = (current && thumbs[current.id]?.urls) ?? {};
  /** The photo as cropped and filtered now, small. */
  const pictureOf = (id: string) => {
    const urls = thumbs[id]?.urls;
    if (!urls) return undefined;
    const filter = edits[id]?.filter;
    return (filter && urls[filter]) ?? Object.values(urls)[0];
  };
  const posterOf = (image: ReviewImage) => image.poster ?? posters[image.id];
  // What the stage shows until the photo itself can: the crop in Preview; the whole photo in Crop,
  // unless the photo is turned, which the poster is not.
  const crop = current && pictureOf(current.id);
  const poster = current && posterOf(current);
  const standIn = (cropping && !edit?.rotation ? (poster ?? crop) : (crop ?? poster)) ?? null;
  const settlingHere = !cropping && bitmap !== null && settling === current?.id;
  const uncroppedOf = (id: string) => {
    const own = edits[id];
    return own ? isUncropped(own) : checks[id]?.uncropped === true;
  };
  const uncropped = edit !== undefined && current !== undefined && uncroppedOf(current.id);
  const guess = edit ? guessOf(edit) : null;
  // The editor starts on our guess as a draft: only Done or a moved handle saves it.
  const cropEdit = guess && edit ? resetToDetected(edit) : (edit ?? null);
  const choosable = plan !== null && plan.options.length > 1;
  // The last check of a photo stays on screen while its crop is dragged, so the text doesn't flicker
  // and swap with the hint; upload still sends only a check made for the crop it sends.
  // A check made from a small copy of an off-screen photo marks the strip, but the row for the
  // photo on screen waits for the full-size check, so a Retake is never offered on a rougher one.
  const warnedOf = (id: string, shown = false) => {
    const made = checks[id];
    return made && !(shown && made.background) ? warnedIssues(made.check.issues) : [];
  };
  const canRetake = onRetake !== undefined && current?.source === "camera";
  const warning = current ? photoHint(warnedOf(current.id, true), canRetake, cropping) : null;
  // The live region changes when the photo changes or its warning text does, never on a re-check
  // of the same text, so nudging a corner doesn't repeat it. It is cleared for a clean photo.
  const label = images.length > 1 ? `Photo ${Math.min(index, images.length - 1) + 1}: ` : "";
  useEffect(() => {
    if (!currentId) return;
    const switched = shownId.current !== currentId;
    shownId.current = currentId;
    const say = announcementFor(announced.current, currentId, warning, label, switched);
    if (say !== null) setAnnouncement(say);
  }, [currentId, warning, label]);
  // The row fades in once per photo: moving between steps or crop changes don't replay it.
  useEffect(() => {
    if (!warning || !currentId) return;
    const timer = window.setTimeout(() => faded.current.add(currentId), 250);
    return () => window.clearTimeout(timer);
  }, [warning, currentId]);
  // Beside the text, in the same place before and after, so focus stays on it.
  const guessAction =
    guess || (edit && tookGuess(edit)) ? (
      <Button
        aria-label={guess ? undefined : "Undo crop"}
        className="h-11 shrink-0 px-3"
        disabled={locked}
        focusableWhenDisabled
        onClick={guess ? useGuess : undoGuess}
        size="sm"
        variant="outline"
      >
        {guess ? "Use this crop" : "Undo"}
      </Button>
    ) : null;
  const warningIcon = <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />;
  const warningRow = (otherAction: ReactNode) => (
    <MessageRow
      action={
        canRetake ? (
          <Button
            className="relative shrink-0 px-3 max-md:h-8 after:absolute after:inset-x-0 after:-inset-y-1.5"
            disabled={locked}
            focusableWhenDisabled
            onClick={() => current && onRetake(current.id)}
            size="sm"
            variant="outline"
          >
            <Camera aria-hidden="true" />
            Retake
          </Button>
        ) : (
          otherAction
        )
      }
      className={cn(
        !faded.current.has(currentId ?? "") &&
          "motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0",
      )}
      icon={warningIcon}
    >
      <p data-testid="photo-check">{warning}</p>
    </MessageRow>
  );
  const pickerOptions = plan
    ? plan.options.map((option) => ({ ...option, bytes: fresh?.files[option.id]?.size }))
    : [];

  const tool = "min-h-11 flex-1 px-1 text-xs md:justify-start md:px-3 md:text-sm";
  const tools = adjustTools(cropEdit);
  const state = adjustState(cropEdit);
  const noOutlineId = useId();
  // An unavailable tool is aria-disabled, not disabled, so focus stays on it after use.
  const unavailable = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

  function autoCrop() {
    if (!edit || !tools.autoCrop) return;
    update({ ...resetToDetected(edit), settled: true });
    setStatus(AUTO_CROP_ANNOUNCEMENT);
  }

  function chooseFullImage() {
    if (!edit || !tools.fullImage) return;
    update({ ...fullImage(edit), settled: true });
    setStatus(FULL_IMAGE_ANNOUNCEMENT);
  }

  function useGuess() {
    if (!edit) return;
    update({ ...resetToDetected(edit), settled: true });
    setStatus(TOOK_GUESS_ANNOUNCEMENT);
  }

  /** Back to how the photo opened: whole, with the outline drawn on it. */
  function undoGuess() {
    if (!edit) return;
    update({ ...fullImage(edit), settled: false });
    setStatus(FULL_IMAGE_ANNOUNCEMENT);
  }

  const sizeText = chosen ? (
    <>
      Upload size:{" "}
      <span className="text-foreground">
        {chosenFailure === "too-large" ? `over ${CAP_LABEL}` : SIZE_LABELS[chosen.id]}
      </span>
    </>
  ) : null;
  // Only when it matters.
  const note =
    [
      plan?.long && "Long receipt: sent at the highest size the model reads.",
      edit?.filter === "bw" &&
        (chosen?.id === "compact" || chosen?.id === "smaller"
          ? `At ${SIZE_LABELS[chosen.id]}, B&W can lose light print.`
          : "B&W suits faded receipts but can lose light print."),
    ]
      .filter(Boolean)
      .join(" ") || null;

  const stepName = cropping ? "Crop" : "Preview";
  const backName = cropping ? "Back to preview" : "Back without uploading";
  const photoLine = count > 1 ? `Photo ${position} of ${count}` : null;
  const unshowable = current !== undefined && failed[current.id] === true;

  return (
    <FullScreen
      className="bg-background"
      // Not the primary button: Enter on the camera's Done, held a moment too long, would upload.
      initialFocus={stageRef}
      onClose={back}
      onShown={onShown}
      open={!hidden}
      title="Review photos"
    >
      <p aria-live="polite" className="sr-only">
        {stepName}
      </p>
      <p aria-live="polite" className="sr-only" data-testid="status">
        {status}
      </p>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border px-2 py-2 md:hidden",
          fullSize && "hidden",
        )}
      >
        <Button
          aria-label={backName}
          disabled={locked}
          focusableWhenDisabled
          onClick={back}
          size="icon"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <div className="min-w-0 text-center">
          <h2 className="text-sm font-medium">{stepName}</h2>
          {photoLine ? (
            <p className="text-xs text-muted-foreground tabular-nums">{photoLine}</p>
          ) : null}
        </div>
        <Button
          aria-label="Delete this photo"
          disabled={locked}
          focusableWhenDisabled
          onClick={() => setConfirmDelete(true)}
          size="icon"
          variant="ghost"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          aria-busy={!(bitmap && edit) && !unshowable}
          aria-label={
            cropping
              ? count > 1
                ? `Crop photo ${position} of ${count}`
                : "Crop photo"
              : (photoLine ?? "Photo")
          }
          className={cn(
            "relative shrink-0 bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-auto md:min-w-0 md:flex-1",
            // On a phone the full-size view takes the whole screen; on desktop the stage. Otherwise
            // the stage takes what the rows around it (25.5rem) leave, so nothing needs scrolling.
            fullSize
              ? "max-md:flex-1"
              : cn(
                  "h-[clamp(var(--least),calc(100svh_-_25.5rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom)),34rem)]",
                  // One photo has no strip, so the smallest phones have room for more of it.
                  count > 1 ? "[--least:8.5rem]" : "[--least:12rem]",
                ),
          )}
          data-testid="stage"
          ref={stageRef}
          role="group"
          tabIndex={-1}
        >
          <div className="absolute inset-0">
            {unshowable ? (
              <p className="flex size-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
                <span className="max-w-xs">
                  This photo can&apos;t be shown in this browser. It uploads as it is.
                </span>
              </p>
            ) : (
              <>
                {current && !cropping ? (
                  <div className="size-full" inert={fullSize}>
                    <ResultPreview
                      bitmap={bitmap}
                      edit={edit ?? null}
                      inspectRef={inspectRef}
                      key={current.id}
                      guess={guess}
                      inspectName={
                        count > 1
                          ? `See photo ${position} at full size`
                          : "See the photo at full size"
                      }
                      onInspect={() => setFullSize(true)}
                      onSettled={settled}
                      slow={slow}
                      standIn={settlingHere ? null : standIn}
                      upload={uploadUrl}
                    />
                  </div>
                ) : null}
                {bitmap && (cropping || settlingHere) ? (
                  <div className="absolute inset-0" inert={!cropping} key="editor">
                    <CropEditor
                      bitmap={bitmap}
                      edit={cropEdit}
                      onChange={(next) => update(keptCrop(next))}
                    />
                  </div>
                ) : cropping && standIn ? (
                  // Placed as the editor places the photo, so nothing moves when it takes over.
                  // eslint-disable-next-line @next/next/no-img-element -- a local data: URL
                  <img
                    alt=""
                    className="absolute inset-0 size-full object-contain p-[22px]"
                    data-testid="stand-in"
                    decoding="sync"
                    src={standIn}
                  />
                ) : cropping && slow ? (
                  <LoadingPhoto />
                ) : null}
                {fullSize ? (
                  <FullSizeView
                    failed={chosenFailure !== undefined}
                    file={chosenFile}
                    onDone={closeFullSize}
                    url={uploadUrl}
                  />
                ) : slow && (bitmap || standIn) ? (
                  <p className="pointer-events-none absolute top-3 left-1/2 flex w-max -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-background/90 px-3 py-1.5 text-sm text-foreground backdrop-blur-sm motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0">
                    <Loader2
                      aria-hidden="true"
                      className="size-4 animate-spin motion-reduce:animate-none"
                    />
                    Finding the receipt…
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>

        <div
          className={cn(
            "mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col md:max-w-none md:flex-none md:basis-88 md:border-l md:border-border",
            fullSize && "max-md:hidden",
          )}
        >
          <div className="hidden min-h-15 items-center gap-2 px-5 pt-5 md:flex">
            <Button
              aria-label={backName}
              className="-ml-2"
              disabled={locked}
              focusableWhenDisabled
              onClick={back}
              size="icon"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-medium">{stepName}</h2>
              {photoLine ? (
                <p className="text-xs text-muted-foreground tabular-nums">{photoLine}</p>
              ) : null}
            </div>
            <Button
              aria-label="Delete this photo"
              disabled={locked}
              focusableWhenDisabled
              onClick={() => setConfirmDelete(true)}
              size="icon"
              variant="ghost"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>

          <div
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pt-2.5 md:px-5"
            data-testid="panel-body"
            ref={bodyRef}
          >
            {cropping ? (
              <>
                <div data-testid="controls" className="grid grid-cols-3 gap-1 md:grid-cols-1">
                  <Button
                    className={tool}
                    disabled={!edit}
                    onClick={() => edit && update(rotateClockwise(edit))}
                    variant="ghost"
                  >
                    <RotateCw aria-hidden="true" />
                    Rotate
                  </Button>
                  <Button
                    aria-describedby={state === "none-found" ? noOutlineId : undefined}
                    aria-disabled={!tools.autoCrop}
                    className={cn(tool, unavailable)}
                    onClick={autoCrop}
                    variant="ghost"
                  >
                    <Crop aria-hidden="true" />
                    Auto crop
                  </Button>
                  <Button
                    aria-disabled={!tools.fullImage}
                    aria-label="Use whole photo"
                    className={cn(tool, unavailable)}
                    onClick={chooseFullImage}
                    variant="ghost"
                  >
                    <Maximize aria-hidden="true" />
                    Whole photo
                  </Button>
                </div>
                <div
                  className="flex shrink-0 flex-col gap-2 text-center text-xs text-muted-foreground md:text-left"
                  data-testid="hint"
                >
                  {state === "finding" ? null : <p>{adjustHint(state)}</p>}
                  <p className="sr-only" id={noOutlineId}>
                    No outline was found.
                  </p>
                  {warning ? warningRow(null) : null}
                </div>
              </>
            ) : (
              <>
                <div
                  className="flex h-11 shrink-0 items-center justify-between gap-2 text-xs text-muted-foreground"
                  data-testid="controls"
                >
                  {choosable ? (
                    <button
                      aria-controls="upload-size"
                      aria-expanded={sizeOpen}
                      className="-ml-1 inline-flex h-full items-center gap-1 rounded-md px-1 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid="size-change"
                      disabled={locked}
                      onClick={() => setSizeOpen((open) => !open)}
                      type="button"
                    >
                      <span>{sizeText}</span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 text-foreground transition-transform motion-reduce:transition-none",
                          sizeOpen && "rotate-180",
                        )}
                      />
                    </button>
                  ) : (
                    <p>{sizeText}</p>
                  )}
                  {unshowable ? null : (
                    <div className="flex shrink-0 gap-2">
                      <Button
                        aria-label="Rotate photo"
                        className="size-11"
                        disabled={!edit || locked}
                        focusableWhenDisabled
                        onClick={() => edit && update(rotateClockwise(edit))}
                        size="icon"
                        variant="outline"
                      >
                        <RotateCw aria-hidden="true" />
                      </Button>
                      <Tooltip onOpenChange={setCropTip} open={cropTip}>
                        <TooltipTrigger
                          delay={400}
                          render={
                            <Button
                              aria-label={count > 1 ? `Crop photo ${position}` : "Crop photo"}
                              className="h-11"
                              disabled={locked}
                              onClick={openCrop}
                              ref={cropRef}
                              variant="outline"
                            />
                          }
                        >
                          <Crop aria-hidden="true" className={cn(uncropped && "text-warning")} />
                          Crop
                        </TooltipTrigger>
                        <TooltipContent>Adjust the corners</TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                </div>
                {sizeOpen && choosable ? (
                  <div className="shrink-0" ref={pickerRef}>
                    <SizePicker
                      disabled={locked}
                      id="upload-size"
                      onChange={chooseSize}
                      options={pickerOptions}
                      photos={count}
                      value={chosen!.id}
                    />
                  </div>
                ) : null}
                <div
                  aria-label="Filter"
                  className="grid h-21 shrink-0 grid-cols-4 gap-2 md:h-64 md:grid-cols-2"
                  role="group"
                >
                  {FILTERS.map((filter) => (
                    <button
                      aria-pressed={shownFilter === filter}
                      className={cn(
                        "flex flex-col items-center gap-1 rounded-lg p-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        shownFilter === filter ? "text-foreground" : "text-muted-foreground",
                      )}
                      disabled={!edit || locked}
                      key={filter}
                      onClick={() => chooseFilter(filter)}
                      type="button"
                    >
                      <span
                        className={cn(
                          "block h-14 w-full overflow-hidden rounded-md border-2 bg-muted md:h-24",
                          shownFilter === filter ? "border-primary" : "border-transparent",
                        )}
                      >
                        {filterThumbs[filter] ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL
                          <img
                            alt=""
                            className="size-full object-cover"
                            src={filterThumbs[filter]}
                          />
                        ) : null}
                      </span>
                      {FILTER_LABELS[filter]}
                    </button>
                  ))}
                </div>
                <div className="min-h-12 shrink-0 text-xs" data-testid="hint">
                  {warning ? (
                    warningRow(guessAction)
                  ) : uncropped ? (
                    <MessageRow
                      action={guessAction}
                      icon={<Crop aria-hidden="true" className="size-4 shrink-0 text-warning" />}
                    >
                      {guess
                        ? "We're not sure of the edges. Use this crop, or upload the whole photo."
                        : "Not cropped. We couldn't find the edges. Crop it, or upload it as it is."}
                    </MessageRow>
                  ) : guessAction ? (
                    <MessageRow action={guessAction} calm>
                      {note ?? "Cropped. Check that nothing is cut off."}
                    </MessageRow>
                  ) : note ? (
                    <p className="text-center text-muted-foreground md:text-left">{note}</p>
                  ) : null}
                </div>
              </>
            )}

            {alsoReading.length > 0 ? (
              <p className="text-center text-xs text-muted-foreground md:text-left">
                Also uploading, as picked:{" "}
                <span className="font-mono">{alsoReading.join(", ")}</span>
              </p>
            ) : null}
          </div>

          {/* Outside the scrolling part, so the photos, Upload and why it failed never leave the screen. */}
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-2 pb-3 md:p-5">
            {held === "edit" ? (
              <Alert className="px-3 py-2 text-sm" variant="destructive">
                <CircleAlert aria-hidden="true" />
                <p>
                  This photo&apos;s crop, turn or filter couldn&apos;t be saved on this device, so
                  it wasn&apos;t sent. Try Upload again, change the edit, or delete the photo.
                </p>
              </Alert>
            ) : held === "too-large" ? (
              <Alert className="px-3 py-2 text-sm" variant="destructive">
                <CircleAlert aria-hidden="true" />
                <p>
                  This photo is still over {CAP_LABEL} after compressing, so it wasn&apos;t sent.
                  Crop closer to the receipt, or delete the photo.
                </p>
              </Alert>
            ) : null}
            {uploadError ? (
              <Alert className="px-3 py-2 text-sm" variant="destructive">
                <CircleAlert aria-hidden="true" />
                <p>{uploadError}</p>
              </Alert>
            ) : null}
            {count > 1 ? (
              <ul
                aria-label="Photos to upload"
                className="-mx-1 -mt-1.5 -mb-1 flex justify-center-safe gap-2 overflow-x-auto px-1 pt-1.5 pb-1 max-md:[scrollbar-width:none] md:max-h-50 md:flex-wrap md:justify-start md:overflow-y-auto"
                ref={stripRef}
              >
                {images.map((image, i) => {
                  const picture = pictureOf(image.id) ?? posterOf(image);
                  const notSent = heldBack[image.id] !== undefined;
                  const whole = !failed[image.id] && uncroppedOf(image.id);
                  const hard = warnedOf(image.id).length > 0;
                  return (
                    <li key={image.id}>
                      <button
                        aria-current={i === index ? "true" : undefined}
                        aria-label={[
                          `Photo ${i + 1}`,
                          ...(notSent
                            ? ["not sent"]
                            : [whole && "not cropped", hard && "may be hard to read"]),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                        className={cn(
                          "relative block h-14 w-11 scroll-mx-6 rounded-md border-2 bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                          i === index
                            ? "border-primary"
                            : notSent
                              ? "border-destructive"
                              : "border-border",
                        )}
                        onClick={() => setIndex(i)}
                        type="button"
                      >
                        {picture ? (
                          // Its top: the shop's name tells receipts apart, while their middles look alike.
                          // eslint-disable-next-line @next/next/no-img-element -- a local data: URL
                          <img
                            alt=""
                            className="size-full rounded-sm object-cover object-top"
                            src={picture}
                          />
                        ) : null}
                        <span className="absolute bottom-0 left-0 rounded-tr-sm rounded-bl-sm bg-background/80 px-1 font-mono text-2xs text-foreground tabular-nums">
                          {i + 1}
                        </span>
                        {/* One mark: a photo problem first, because cropping can't fix it. */}
                        {hard || whole ? (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 bottom-0 flex size-4 items-center justify-center rounded-full bg-background ring-1 ring-border"
                            data-testid={hard ? "check-mark" : "crop-mark"}
                          >
                            {hard ? (
                              <TriangleAlert className="size-3 text-warning" />
                            ) : (
                              <Crop className="size-3 text-warning" />
                            )}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            <Button
              className={cn(
                "data-disabled:pointer-events-none",
                // A photo's first crop is usually quick: dimming at once would flash.
                (slow || working !== null || preparing) && "data-disabled:opacity-50",
              )}
              data-testid="primary"
              disabled={working !== null || (!cropping && (preparing || awaitingEdit))}
              focusableWhenDisabled
              onClick={primary}
              size="lg"
            >
              {working ? (
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              ) : cropping ? null : (
                <ScanText aria-hidden="true" />
              )}
              {working ??
                (cropping
                  ? "Done"
                  : total === 1
                    ? "Upload"
                    : preparing
                      ? "Preparing…"
                      : `Upload ${total} receipts`)}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        cancelLabel="Keep it"
        confirmLabel="Delete photo"
        description={
          count === 1
            ? "This was the only photo, so the review closes. Nothing has been uploaded."
            : "It won't be uploaded. Photos taken here aren't saved anywhere else."
        }
        destructive
        onConfirm={() => {
          setConfirmDelete(false);
          remove();
        }}
        onOpenChange={setConfirmDelete}
        open={confirmDelete}
        title={`Delete photo ${position}?`}
      />
      <ConfirmDialog
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        description={
          count === 1
            ? "It hasn't been uploaded. A photo taken here isn't saved anywhere else."
            : "They haven't been uploaded. Photos taken here aren't saved anywhere else."
        }
        destructive
        onConfirm={() => {
          setConfirmClose(false);
          onCancel();
        }}
        onOpenChange={setConfirmClose}
        open={confirmClose}
        title={count === 1 ? "Discard this photo?" : `Discard ${count} photos?`}
      />
    </FullScreen>
  );
}
