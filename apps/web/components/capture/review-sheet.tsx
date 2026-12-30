"use client";

import { Alert } from "@receipt-ocr/ui/components/alert";
import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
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
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  editFromDetection,
  editKey,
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
  uploadInfo,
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
} from "@/lib/capture/adjust-state";
import { CropEditor } from "./crop-editor";
import { FullScreen } from "./full-screen";
import { FullSizeView } from "./full-size-view";
import { ResultPreview } from "./result-preview";
import { Bytes, formatSize, SIZE_LABELS, SizePicker, Slot } from "./size-picker";

type Step = "adjust" | "preview";

export type ReviewImage = {
  id: string;
  blob: Blob;
  name: string;
  source?: CropSource;
  /** The outline the camera showed when the photo was taken; null if it showed none. */
  live?: LiveOutline | null;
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
  live?: LiveOutline | null,
  options?: { shown: boolean },
): Promise<EditState> {
  const detection = await startingDetection(live, () => detectStillPhoto(bitmap));
  return editFromDetection(detection, rememberedFilter(), options);
}

/** How long detection runs before the "Finding the receipt…" pill appears. */
const FINDING_PILL_MS = 400;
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

const autoCropName = <span className="font-medium text-foreground">Auto crop</span>;

/** The hint under the tools for each state of Adjust corners. */
function adjustHint(state: Exclude<ReturnType<typeof adjustState>, "finding">) {
  const choose = (
    <>
      <span className="pointer-fine:hidden">Tap</span>
      <span className="hidden pointer-fine:inline">Choose</span>
    </>
  );
  switch (state) {
    case "on-outline":
      return "Cropped to the receipt we found. Check the edges, or drag a corner or side to fix them.";
    case "unsure-outline":
      return "We're less sure of these edges. Check them before you continue.";
    case "full-kept":
      return (
        <>
          Using the full image. {choose} {autoCropName} to crop to the receipt again, or drag the
          corners.
        </>
      );
    case "unsure-full":
      return (
        <>
          We weren&apos;t sure of the receipt&apos;s edges, so this starts with the full image. Try{" "}
          {autoCropName}, or drag a corner or side to them.
        </>
      );
    case "adjusted":
      return "Drag a corner or side to the edge of the receipt, or select one and use the arrow keys.";
    case "none-found":
      return "We couldn't find the receipt's edges. Drag a corner or side to them, or select one and use the arrow keys.";
  }
}

type HeldBack = "edit" | "too-large";

/**
 * Every photo is checked here before upload, in two steps like a document scanner: adjust the
 * corners (and turn), then preview the flattened page with a filter. The preview step encodes the
 * real upload, so the picture, the size and the full-size view all show the file that will be
 * sent. The layout never changes size between actions: the stage is a fixed box, and every row
 * around it reserves its space.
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
  const [step, setStep] = useState<Step>("adjust");
  const [edits, setEdits] = useState<Record<string, EditState>>({});
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  // Kept after an edit until the new encode lands, so the size line shows the last values dimmed.
  const [encodes, setEncodes] = useState<Record<string, Encodes>>({});
  // Photos that couldn't be sent; held back until the edit changes or Upload succeeds.
  const [heldBack, setHeldBack] = useState<Record<string, HeldBack>>({});
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Tagged with the photo and crop they show, so another photo's strip is never reused.
  const [thumbs, setThumbs] = useState<{
    key: string;
    urls: Partial<Record<Filter, string>>;
  } | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Checked>>({});
  const [announcement, setAnnouncement] = useState("");
  // What detection found and what the tools did; apart from the photo warning above.
  const [status, setStatus] = useState("");
  // Photos where the user has pressed Auto crop or Full image.
  const [chose, setChose] = useState<Record<string, true>>({});
  const announced = useRef<Record<string, string>>({});
  const shownId = useRef<string | undefined>(undefined);
  const checksRef = useRef(checks);
  const editsRef = useRef<Record<string, EditState>>({});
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
  });

  // A photo the parent replaced under the same id (Retake): forget everything about the old one.
  useEffect(() => {
    const changed = initial.filter((next) =>
      images.some((o) => o.id === next.id && o.blob !== next.blob),
    );
    if (changed.length === 0) return;
    const ids = new Set(changed.map((c) => c.id));
    const drop = <T,>(all: Record<string, T>) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(id)));
    /* eslint-disable react-hooks/set-state-in-effect */
    setImages((all) => all.map((o) => changed.find((c) => c.id === o.id) ?? o));
    setEdits(drop);
    setChose(drop);
    setChecks(drop);
    for (const id of ids) delete announced.current[id];
    setAnnouncement("");
    setEncodes(drop);
    setFailed(drop);
    setHeldBack(drop);
    setLoaded((l) => (l && ids.has(l.id) ? null : l));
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
  const primaryRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const job = useRef<{ token: string; cancel: () => void } | null>(null);

  const current = images[Math.min(index, images.length - 1)];
  const edit = current ? edits[current.id] : undefined;
  const bitmap = loaded && current && loaded.id === current.id ? loaded.bitmap : null;
  const finding = !(bitmap && edit);
  // Upload waits for the shown photo's edit, so that photo is sent as it was seen.
  const awaitingEdit = current !== undefined && !edit && !failed[current.id];
  const findingId = finding ? current?.id : undefined;
  const [findingFor, setFindingFor] = useState<string | null>(null);
  // The "Finding the receipt…" pill waits 400 ms, so a quick detection never flashes it.
  const pill = findingId !== undefined && findingFor === findingId;
  useEffect(() => {
    if (!findingId) return;
    const timer = window.setTimeout(() => setFindingFor(findingId), FINDING_PILL_MS);
    return () => {
      window.clearTimeout(timer);
      setFindingFor(null);
    };
  }, [findingId]);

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
  const plan = useMemo(
    () => (bitmap && edit ? uploadPlan(renderedSize(bitmap, edit, FULL_RENDER)) : null),
    [bitmap, edit],
  );
  const chosen = plan ? chosenOption(plan, size) : null;

  // After the viewer closes, once the preview is no longer inert: focus can't land before that.
  useEffect(() => {
    if (fullSize || !returnFocus.current) return;
    returnFocus.current = false;
    inspectRef.current?.focus();
  }, [fullSize]);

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
          startingEdit(decoded, current.live, { shown: true }),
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
      }
    };
  }, [current]);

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

  // Stops a run when the sheet closes.
  useEffect(() => () => job.current?.cancel(), []);

  // Small previews of each filter on the flattened crop (preview step only).
  const shapeKey = edit && current ? shapeKeyOf(current.id, edit) : "";
  useEffect(() => {
    if (step !== "preview" || !bitmap || !edit) return;
    const timer = window.setTimeout(() => {
      const next: Partial<Record<Filter, string>> = {};
      try {
        for (const filter of FILTERS) {
          next[filter] = renderPreview(bitmap, { ...edit, filter }, THUMB_RENDER);
        }
      } catch {
        // Out of canvas memory: the buttons still work without their previews.
      }
      setThumbs({ key: shapeKey, urls: next });
    }, 50);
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
            await startingEdit(small, image.live),
            turnOf(uprightRef.current?.checks.peek(image.blob)),
          );
        const started = performance.now();
        const check = checkOnBitmap(small, smallEdit);
        const info = photoCheckInfo(check, performance.now() - started, image.retaken);
        const key = shapeKeyOf(image.id, smallEdit);
        setChecks((all) => addCheck(all, image.id, { key, check, info, background: true }));
      },
    });
    // Reruns when the photos change (a retake) or work starts or ends, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mayCheckOthers, images]);

  const entry = current ? encodes[current.id] : undefined;
  const fresh = entry && edit && entry.key === editKey(edit) ? entry : undefined;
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

  /** Back one step, then close: the header arrow and Escape do the same. */
  function back() {
    if (fullSize) closeFullSize();
    else if (step === "preview") setStep("adjust");
    else setConfirmClose(true);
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
                  startingEdit(bitmap, image.live),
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
    if (step === "adjust") setStep("preview");
    else send();
  }

  function adjust() {
    setFullSize(false);
    setStep("adjust");
  }

  const count = images.length;
  const total = count + alsoReading.length;
  const position = Math.min(index, count - 1) + 1;
  const adjusting = step === "adjust";
  const held = current ? heldBack[current.id] : undefined;
  // Same photo, new crop: the old strip stays until the new one is drawn.
  const stripThumbs = current && thumbs?.key.startsWith(`${current.id}:`) ? thumbs.urls : {};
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
  const warning = current ? photoHint(warnedOf(current.id, true), canRetake, adjusting) : null;
  // The live region changes when the photo changes or its warning text does, never on a re-check
  // of the same text, so nudging a corner doesn't repeat it. It is cleared for a clean photo.
  const currentId = current?.id;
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
  const warningRow = warning ? (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 py-1.5 pr-1.5 pl-3 text-left text-foreground",
        // eslint-disable-next-line react-hooks/refs
        !faded.current.has(currentId ?? "") &&
          "motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0",
      )}
    >
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1" data-testid="photo-check">
        {warning}
      </p>
      {canRetake ? (
        <Button
          className="relative shrink-0 px-3 max-md:h-8 after:absolute after:inset-x-0 after:-inset-y-1.5"
          onClick={() => current && onRetake(current.id)}
          size="sm"
          variant="outline"
        >
          <Camera aria-hidden="true" />
          Retake
        </Button>
      ) : null}
    </div>
  ) : null;
  // The last real file for this photo at this choice, shown dimmed while a new one is encoded.
  const staleFile = !fresh && entry && chosen ? entry.files[chosen.id] : undefined;
  const shownFile = chosenFile ?? staleFile ?? null;
  const info = chosenFile ? uploadInfo(chosenFile) : undefined;
  const shownSize = info ?? chosen;
  const busy = plan !== null && !chosenFile && !chosenFailure;
  const pickerOptions = plan
    ? plan.options.map((option) => ({ ...option, bytes: fresh?.files[option.id]?.size }))
    : [];

  const tool = "min-h-11 flex-1 px-1 text-xs md:justify-start md:px-3 md:text-sm";
  const tools = adjustTools(edit ?? null);
  const state = adjustState(edit ?? null, current ? chose[current.id] === true : false);
  const noOutlineId = useId();
  // An unavailable tool is aria-disabled, not disabled, so focus stays on it after use.
  const unavailable = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

  function autoCrop() {
    if (!edit || !current || !tools.autoCrop) return;
    update(resetToDetected(edit));
    setChose((all) => ({ ...all, [current.id]: true }));
    setStatus(AUTO_CROP_ANNOUNCEMENT);
  }

  function chooseFullImage() {
    if (!edit || !current || !tools.fullImage) return;
    update(fullImage(edit));
    setChose((all) => ({ ...all, [current.id]: true }));
    setStatus(FULL_IMAGE_ANNOUNCEMENT);
  }

  const sizeText = shownSize ? (
    <span data-testid="resolution">
      <Slot>{shownSize.width}</Slot> × <Slot>{shownSize.height}</Slot> px ·{" "}
      {chosenFailure === "too-large" ? (
        `over ${CAP_LABEL}`
      ) : (
        <Bytes bytes={chosenFailure ? null : shownFile?.size} />
      )}
    </span>
  ) : null;

  return (
    <FullScreen
      className="bg-background"
      initialFocus={primaryRef}
      onClose={back}
      onShown={onShown}
      open={!hidden}
      title="Review photos"
    >
      <p aria-live="polite" className="sr-only">
        {adjusting ? "Crop" : "Preview"}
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
          aria-label={adjusting ? "Back without uploading" : "Back to adjust corners"}
          onClick={back}
          size="icon"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <div className="min-w-0 text-center">
          <h2 className="text-sm font-medium">{adjusting ? "Adjust corners" : "Preview"}</h2>
          <p className="h-4 text-xs text-muted-foreground tabular-nums">
            {count > 1 ? `Photo ${position} of ${count}` : null}
          </p>
        </div>
        <Button
          aria-label="Delete this photo"
          onClick={() => setConfirmDelete(true)}
          size="icon"
          variant="ghost"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          className={cn(
            "relative shrink-0 bg-muted/40 md:h-auto md:min-w-0 md:flex-1",
            // On a phone the full-size view takes the whole screen; on desktop the stage.
            fullSize ? "max-md:flex-1" : "h-[clamp(12rem,40svh,34rem)]",
          )}
          aria-busy={finding && !(current && failed[current.id])}
          data-testid="stage"
        >
          <div className="absolute inset-0 flex flex-col">
            {current && failed[current.id] ? (
              <p className="m-auto max-w-xs px-6 text-center text-sm text-muted-foreground">
                This photo can&apos;t be shown in this browser. It uploads as it is.
              </p>
            ) : bitmap && (edit || adjusting) ? (
              adjusting ? (
                <CropEditor bitmap={bitmap} edit={edit ?? null} onChange={update} />
              ) : edit ? (
                <>
                  <div className="size-full" inert={fullSize}>
                    <ResultPreview
                      bitmap={bitmap}
                      edit={edit}
                      inspectRef={inspectRef}
                      onInspect={() => setFullSize(true)}
                      upload={uploadUrl}
                    />
                  </div>
                  {fullSize ? (
                    <FullSizeView
                      failed={chosenFailure !== undefined}
                      file={chosenFile}
                      onDone={closeFullSize}
                      url={uploadUrl}
                    />
                  ) : null}
                </>
              ) : null
            ) : adjusting ? null : (
              <p className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2
                  aria-hidden="true"
                  className="size-4 animate-spin motion-reduce:animate-none"
                />
                Preparing the preview…
              </p>
            )}
          </div>
          {adjusting && pill && !(current && failed[current.id]) ? (
            <p className="pointer-events-none absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-background/80 px-3 py-1.5 text-sm text-foreground backdrop-blur-sm dark motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0">
              <Loader2
                aria-hidden="true"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
              Finding the receipt…
            </p>
          ) : null}
        </div>

        <div
          className={cn(
            "mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col overflow-y-auto gap-3 px-3 pt-3 pb-3 md:max-w-none md:flex-none md:basis-88 md:border-l md:border-border md:p-5",
            fullSize && "max-md:hidden",
          )}
        >
          <div className="hidden items-start gap-2 md:flex">
            <Button
              aria-label={adjusting ? "Back without uploading" : "Back to adjust corners"}
              className="-ml-2"
              onClick={back}
              size="icon"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-medium">{adjusting ? "Adjust corners" : "Preview"}</h2>
              <p className="h-4 text-xs text-muted-foreground tabular-nums">
                {count > 1 ? `Photo ${position} of ${count}` : null}
              </p>
            </div>
            <Button
              aria-label="Delete this photo"
              onClick={() => setConfirmDelete(true)}
              size="icon"
              variant="ghost"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>

          {/* The same height in both steps, so nothing below it moves when the step changes. */}
          <div className="h-[5.5rem] shrink-0 md:h-64" data-testid="controls">
            {adjusting ? (
              <div className="grid grid-cols-3 gap-1 md:grid-cols-1">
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
                  aria-label="Use full image"
                  className={cn(tool, unavailable)}
                  onClick={chooseFullImage}
                  variant="ghost"
                >
                  <Maximize aria-hidden="true" />
                  Full image
                </Button>
              </div>
            ) : (
              <div
                aria-label="Filter"
                className="grid grid-cols-4 gap-2 md:grid-cols-2"
                role="group"
              >
                {FILTERS.map((filter) => (
                  <button
                    aria-pressed={edit?.filter === filter}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg p-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      edit?.filter === filter ? "text-foreground" : "text-muted-foreground",
                    )}
                    disabled={!edit}
                    key={filter}
                    onClick={() => chooseFilter(filter)}
                    type="button"
                  >
                    <span
                      className={cn(
                        "block h-14 w-full overflow-hidden rounded-md border-2 bg-muted md:h-24",
                        edit?.filter === filter ? "border-primary" : "border-transparent",
                      )}
                    >
                      {stripThumbs[filter] ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL
                        <img alt="" className="size-full object-cover" src={stripThumbs[filter]} />
                      ) : null}
                    </span>
                    {FILTER_LABELS[filter]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* The size line and hint: a fixed block in both steps; only the open picker adds to it. */}
          <div
            className="min-h-[5.75rem] shrink-0 text-center text-xs text-muted-foreground md:min-h-[5.75rem] md:text-left"
            data-testid="hint"
          >
            {adjusting ? (
              <div className="flex flex-col gap-2 pt-1">
                {state === "finding" ? null : <p>{adjustHint(state)}</p>}
                <p className="sr-only" id={noOutlineId}>
                  No outline was found.
                </p>
                {warningRow}
              </div>
            ) : (
              <>
                <div
                  aria-busy={busy}
                  className={cn(
                    "flex h-11 items-center justify-center whitespace-nowrap transition-opacity motion-reduce:transition-none md:h-8 md:justify-start",
                    busy && shownFile && "opacity-60",
                  )}
                >
                  {choosable ? (
                    <button
                      aria-controls="upload-size"
                      aria-expanded={sizeOpen}
                      className="-mx-2 inline-flex h-full items-center gap-1 rounded-md px-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid="size-change"
                      onClick={() => setSizeOpen((open) => !open)}
                      type="button"
                    >
                      {sizeText}
                      <span className="text-foreground">· Change</span>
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
                </div>
                {sizeOpen && choosable ? (
                  <div className="mt-1 mb-2 text-left" ref={pickerRef}>
                    <SizePicker
                      id="upload-size"
                      onChange={chooseSize}
                      options={pickerOptions}
                      photos={count}
                      value={chosen!.id}
                    />
                  </div>
                ) : null}
                {warning ? (
                  <div className="min-h-12">{warningRow}</div>
                ) : (
                  <p className="h-12">
                    {plan?.long ? "Long receipt: sent at the highest size the model reads. " : null}
                    {fullSize ? null : "Tap the preview to see it at full size."}
                    {edit?.filter === "bw"
                      ? chosen?.id === "compact" || chosen?.id === "smaller"
                        ? ` At ${SIZE_LABELS[chosen.id]}, B&W can lose light print.`
                        : " B&W suits faded receipts but can lose light print."
                      : null}
                  </p>
                )}
              </>
            )}
          </div>

          {held === "edit" ? (
            <Alert className="px-3 py-2 text-sm" variant="destructive">
              <CircleAlert aria-hidden="true" />
              <p>
                This photo&apos;s crop, turn or filter couldn&apos;t be saved on this device, so it
                wasn&apos;t sent. Try Upload again, change the edit, or delete the photo.
              </p>
            </Alert>
          ) : held === "too-large" ? (
            <Alert className="px-3 py-2 text-sm" variant="destructive">
              <CircleAlert aria-hidden="true" />
              <p>
                This photo is still over {CAP_LABEL} after compressing, so it wasn&apos;t sent. Crop
                closer to the receipt, or delete the photo.
              </p>
            </Alert>
          ) : null}
          {uploadError ? (
            <Alert className="px-3 py-2 text-sm" variant="destructive">
              <CircleAlert aria-hidden="true" />
              <p>{uploadError}</p>
            </Alert>
          ) : null}

          <div className="mt-auto flex flex-col gap-2">
            {count > 1 ? (
              <ul
                aria-label="Photos to upload"
                className="-mx-1 -mt-1.5 -mb-1 flex justify-center gap-2 overflow-x-auto px-1 pt-1.5 pb-1 md:flex-wrap md:justify-start"
              >
                {images.map((image, i) => (
                  <li key={image.id}>
                    <button
                      aria-current={i === index ? "true" : undefined}
                      aria-label={
                        heldBack[image.id]
                          ? `Photo ${i + 1}, not sent`
                          : warnedOf(image.id).length > 0
                            ? `Photo ${i + 1}, may be hard to read`
                            : `Photo ${i + 1}`
                      }
                      className={cn(
                        "relative flex size-11 items-center justify-center rounded-md border-2 font-mono text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        i === index
                          ? "border-primary text-foreground"
                          : heldBack[image.id]
                            ? "border-destructive text-destructive"
                            : "border-border text-muted-foreground",
                      )}
                      onClick={() => setIndex(i)}
                      type="button"
                    >
                      {i + 1}
                      {warnedOf(image.id).length > 0 ? (
                        <span
                          aria-hidden="true"
                          className="absolute -top-1 -right-1 size-2.5 rounded-full bg-warning ring-2 ring-background"
                        />
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {alsoReading.length > 0 ? (
              <p className="text-center text-xs text-muted-foreground md:text-left">
                Also uploading, as picked:{" "}
                <span className="font-mono">{alsoReading.join(", ")}</span>
              </p>
            ) : null}

            <Button
              className="data-disabled:pointer-events-none data-disabled:opacity-50"
              data-testid="primary"
              disabled={working !== null || (!adjusting && (preparing || awaitingEdit))}
              focusableWhenDisabled
              onClick={primary}
              ref={primaryRef}
              size="lg"
            >
              {working ? (
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              ) : adjusting ? null : (
                <ScanText aria-hidden="true" />
              )}
              {working ??
                (adjusting
                  ? "Next"
                  : total === 1
                    ? "Upload"
                    : preparing
                      ? "Preparing…"
                      : `Upload ${total} receipts`)}
            </Button>
            <Button
              className={cn("min-h-11", adjusting && "invisible")}
              disabled={adjusting}
              onClick={adjust}
              tabIndex={adjusting ? -1 : undefined}
              variant="ghost"
            >
              Adjust corners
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
