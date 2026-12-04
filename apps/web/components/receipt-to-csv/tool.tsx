"use client";

import { unsupportedReason, type PageResult, type Unsupported } from "@receipt-ocr/ocr-local";
import type { PhotoIssue } from "@receipt-ocr/vision";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";
import { Button } from "@receipt-ocr/ui/components/button";
import { Card } from "@receipt-ocr/ui/components/card";
import { Progress, ProgressLabel, ProgressValue } from "@receipt-ocr/ui/components/progress";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { MonitorSmartphone, ReceiptText, ScanText, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { catchError } from "next/error";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { photoHint } from "@/lib/capture/photo-check";
import { loadImage } from "@/lib/capture/render";
import type { LocalOcr } from "@/lib/ocr-local/client";
import { guessFields, type Guesses } from "@/lib/receipt-to-csv/guess";
import { photoWarnings } from "@/lib/receipt-to-csv/photo";
import { dropReader, startReader, type Reader } from "@/lib/receipt-to-csv/reader";
import {
  crossedQuarter,
  downloadPercent,
  errorCopy,
  isHeic,
  isPhotoFile,
  resultSummary,
  SAMPLE,
  SIGN_UP_HREF,
  toolError,
  unsupportedLine,
  type ToolError,
} from "@/lib/receipt-to-csv/view";
import { PhotoPicker, type PickerNote } from "./picker";
import { ReceiptResult } from "./result";

/** What is being read: a file the visitor picked, took or dropped, or the bundled sample. */
type Source = { kind: "file"; file: File; camera: boolean } | { kind: "sample" };

export type Photo = {
  url: string;
  alt: string;
  sample: boolean;
  /** Came from "Take a photo", so a warning can offer "Retake photo". */
  camera: boolean;
  heic: boolean;
};

type State =
  | { at: "starting" }
  | { at: "unsupported"; reason: Unsupported }
  | { at: "idle"; note: PickerNote | null }
  | { at: "checking"; photo: Photo }
  | { at: "warned"; photo: Photo; issues: PhotoIssue[] }
  | { at: "preparing"; photo: Photo }
  | { at: "reading"; photo: Photo }
  | {
      at: "result";
      photo: Photo;
      result: PageResult;
      guesses: Guesses;
      readMs: number;
    }
  | { at: "empty"; photo: Photo }
  | { at: "error"; photo: Photo | null; error: ToolError };

/** Preparing is shown only if the reader is still loading after this, so a warm cache never flashes it. */
const PREPARING_AFTER_MS = 300;
const SLOW_DOWNLOAD_MS = 8_000;
const SLOW_READ_MS = 3_000;

const FORMATS_LINE = "This reader takes photos (JPG, PNG or WebP). A free account also reads PDFs.";

export function ReceiptToCsvTool({ batchMax }: { batchMax: number }) {
  const [state, setState] = useState<State>({ at: "starting" });
  const [percent, setPercent] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  /**
   * A line shown while a photo is read and on its result: "one photo at a time" when several were
   * picked, or the formats line when a PDF is picked from a result. The ref is for the read in flight.
   */
  const [notice, setNoticeState] = useState<string | null>(null);
  const noticeRef = useRef<string | null>(null);
  const setNotice = useCallback((text: string | null) => {
    noticeRef.current = text;
    setNoticeState(text);
  }, []);
  const reader = useRef<Reader | null>(null);
  const run = useRef(0);
  const source = useRef<Source | null>(null);
  /** The decoded photo held while a warning waits for "Read it anyway". */
  const held = useRef<ImageBitmap | null>(null);
  const objectUrl = useRef<string | null>(null);
  const announced = useRef(0);
  const libraryInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<"stage" | "title" | "picker" | null>(null);

  const announce = useCallback((text: string) => {
    // A repeat of the same words would not be read again; clear first.
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  useEffect(() => {
    const reason = unsupportedReason();
    // The support probe needs the browser; the server renders the empty starting state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(reason ? { at: "unsupported", reason } : { at: "idle", note: null });
    const runs = run;
    return () => {
      runs.current++;
      dropReader(reader.current);
      reader.current = null;
      held.current?.close();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  // Focus follows the decision in the second opinion: the result heading, warnings and errors take
  // it; the waiting states only hold it so it isn't lost with the button that started them.
  useEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (!target || !stage.current) return;
    if (target === "picker") {
      // Touch and fine-pointer pickers are both rendered; CSS shows one.
      const controls = stage.current.querySelectorAll<HTMLElement>("[data-picker-primary]");
      [...controls].find((el) => el.offsetParent !== null)?.focus();
      return;
    }
    const el =
      target === "title"
        ? stage.current.querySelector<HTMLElement>("[data-stage-title]")
        : stage.current;
    el?.focus({ preventScroll: target === "stage" });
  }, [state]);

  const move = useCallback((next: State, focus: typeof focusTarget.current = null) => {
    focusTarget.current = focus;
    setState(next);
  }, []);

  const ensureReader = useCallback((): Reader => {
    if (reader.current) return reader.current;
    const entry = startReader((from, loaded, total) => {
      if (reader.current !== from) return;
      const now = downloadPercent(loaded, total);
      setPercent(now);
      const quarter = crossedQuarter(announced.current, now);
      if (quarter !== null) {
        announced.current = quarter;
        announce(`Downloading the reader, ${quarter} percent`);
      }
    });
    reader.current = entry;
    announced.current = 0;
    setPercent(0);
    return entry;
  }, [announce]);

  function drop() {
    dropReader(reader.current);
    reader.current = null;
  }

  function releasePhoto() {
    held.current?.close();
    held.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }

  function fail(error: ToolError, photo: Photo | null) {
    move({ at: "error", photo, error }, "title");
  }

  async function read(id: number, photo: Photo, bitmap: ImageBitmap) {
    const alive = () => run.current === id;
    const entry = ensureReader();
    let ocr: LocalOcr;
    if (entry.loaded && entry.ocr) {
      ocr = entry.ocr;
    } else {
      const timer = window.setTimeout(() => {
        if (!alive()) return;
        move({ at: "preparing", photo }, "stage");
        announce("Getting the reader ready");
      }, PREPARING_AFTER_MS);
      try {
        ocr = await entry.ready;
      } catch (error) {
        window.clearTimeout(timer);
        bitmap.close();
        if (reader.current === entry) drop();
        const kind = error instanceof Error && "kind" in error ? String(error.kind) : "runtime";
        const failed = toolError("load", kind as Parameters<typeof toolError>[1]);
        if (alive() && failed) fail(failed, photo);
        return;
      }
      window.clearTimeout(timer);
    }
    if (!alive()) {
      bitmap.close();
      return;
    }
    move({ at: "reading", photo }, "stage");
    announce("Reading the receipt");
    const started = performance.now();
    try {
      const { result } = await ocr.read(bitmap);
      if (!alive()) return;
      const readMs = performance.now() - started;
      if (result.lines.length === 0) {
        move({ at: "empty", photo }, "title");
        announce("No text found");
        return;
      }
      const guesses = guessFields(result.lines);
      move({ at: "result", photo, result, guesses, readMs }, "title");
      announce(
        [resultSummary(result.lines.length, guesses), noticeRef.current].filter(Boolean).join(" "),
      );
    } catch (error) {
      const kind = error instanceof Error && "kind" in error ? String(error.kind) : "runtime";
      const failed = toolError("read", kind as Parameters<typeof toolError>[1]);
      // A worker that ran out of memory or time is already gone; start clean next time.
      if (failed === "read") drop();
      if (alive() && failed) fail(failed, photo);
    }
  }

  async function start(next: Source) {
    const id = ++run.current;
    const alive = () => run.current === id;
    source.current = next;
    releasePhoto();
    const photo: Photo =
      next.kind === "sample"
        ? { url: SAMPLE.src, alt: SAMPLE.alt, sample: true, camera: false, heic: false }
        : {
            url: (objectUrl.current = URL.createObjectURL(next.file)),
            alt: "The receipt photo you chose",
            sample: false,
            camera: next.camera,
            heic: isHeic(next.file),
          };
    // The download starts with the visitor's action, alongside decoding and the photo check.
    ensureReader();
    move({ at: "checking", photo }, "stage");
    if (next.kind === "file") announce("Checking the photo");

    let blob: Blob = next.kind === "file" ? next.file : new Blob();
    if (next.kind === "sample") {
      try {
        const res = await fetch(SAMPLE.src);
        if (!res.ok) throw new Error("sample");
        blob = await res.blob();
      } catch {
        // Offline or a failed deploy: the same "check your connection" error as the reader's files.
        if (alive()) fail("download", photo);
        return;
      }
    }
    let bitmap: ImageBitmap;
    try {
      bitmap = await loadImage(blob);
    } catch {
      if (alive()) fail("image", photo);
      return;
    }
    if (!alive()) {
      bitmap.close();
      return;
    }
    // Our own sample is known to be clean; a warning on it would be absurd.
    const issues = next.kind === "file" ? photoWarnings(bitmap) : [];
    if (issues.length > 0) {
      held.current = bitmap;
      move({ at: "warned", photo, issues }, "title");
      return;
    }
    await read(id, photo, bitmap);
  }

  function readAnyway(photo: Photo) {
    const bitmap = held.current;
    held.current = null;
    if (bitmap) void read(run.current, photo, bitmap);
    else retry();
  }

  function sample() {
    setNotice(null);
    void start({ kind: "sample" });
  }

  function retry() {
    if (source.current) void start(source.current);
  }

  function toIdle(note: PickerNote | null = null) {
    run.current++;
    releasePhoto();
    move({ at: "idle", note }, "picker");
  }

  function cancel() {
    drop();
    toIdle();
  }

  function pick(files: FileList | File[] | null, camera = false) {
    const list = [...(files ?? [])];
    const file = list[0];
    if (!file) return;
    if (!isPhotoFile(file)) {
      // A result stays on screen, with the formats line under its heading.
      if (state.at === "result") {
        setNotice(FORMATS_LINE);
        announce(FORMATS_LINE);
      } else toIdle("formats");
      return;
    }
    const several =
      list.length > 1
        ? `One photo at a time here. A free account reads up to ${batchMax} at once.`
        : null;
    setNotice(several);
    if (several) announce(several);
    void start({ kind: "file", file, camera });
  }

  const choose = () => libraryInput.current?.click();
  const retake = () => cameraInput.current?.click();

  const waiting = state.at === "preparing" || state.at === "reading";
  useEffect(() => {
    if (!waiting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const wide = state.at === "result";

  return (
    <div className={cn("mx-auto w-full", wide ? "max-w-6xl" : "max-w-3xl")}>
      <input
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          pick(event.target.files);
          event.target.value = "";
        }}
        ref={libraryInput}
        tabIndex={-1}
        type="file"
      />
      <input
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          pick(event.target.files, true);
          event.target.value = "";
        }}
        ref={cameraInput}
        tabIndex={-1}
        type="file"
      />
      <p aria-live="polite" className="sr-only" role="status">
        {announcement}
      </p>
      <Card
        className={cn(
          "p-4 outline-none sm:p-5",
          // A stable height across the states, except the short unsupported note.
          state.at !== "unsupported" && "min-h-[22rem] md:min-h-[26rem]",
          wide && "lg:p-6",
        )}
        ref={stage}
        tabIndex={-1}
      >
        <noscript>
          <p className="text-sm text-muted-foreground">
            The reader runs in your browser and needs JavaScript. Everything else on this page works
            without it.{" "}
            <Link
              className="font-medium text-primary underline-offset-4 hover:underline"
              href={SIGN_UP_HREF}
              prefetch={false}
            >
              Start free
            </Link>
          </p>
        </noscript>
        <div className="animate-in fade-in-0 duration-150" key={state.at}>
          <Stage
            onCamera={retake}
            onCancel={cancel}
            onChoose={choose}
            onPick={pick}
            onReadAnother={() => toIdle()}
            onReadAnyway={readAnyway}
            onRetry={retry}
            notice={notice}
            onSample={sample}
            percent={percent}
            state={state}
          />
        </div>
      </Card>
    </div>
  );
}

type StageProps = {
  state: State;
  percent: number;
  notice: string | null;
  onPick: (files: FileList | File[] | null, camera?: boolean) => void;
  onSample: () => void;
  onChoose: () => void;
  onCamera: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onReadAnyway: (photo: Photo) => void;
  onReadAnother: () => void;
};

function Stage(props: StageProps) {
  const { state } = props;
  switch (state.at) {
    case "starting":
      return null;
    case "unsupported":
      return <Unsupported reason={state.reason} />;
    case "idle":
      return (
        <PhotoPicker
          note={state.note}
          onCamera={props.onCamera}
          onChoose={props.onChoose}
          onDrop={props.onPick}
          onSample={props.onSample}
        />
      );
    case "checking":
      return (
        <div className="flex flex-col gap-4">
          <PhotoFrame photo={state.photo} />
          {props.notice && <Notice text={props.notice} />}
        </div>
      );
    case "warned":
      return <Warned {...props} issues={state.issues} photo={state.photo} />;
    case "preparing":
      return <Preparing onCancel={props.onCancel} percent={props.percent} photo={state.photo} />;
    case "reading":
      return <Reading onCancel={props.onCancel} photo={state.photo} />;
    case "result":
      return (
        <ReceiptResult
          guesses={state.guesses}
          notice={props.notice && <Notice text={props.notice} />}
          onChoose={props.onChoose}
          onReadAnother={props.onReadAnother}
          photo={state.photo}
          readMs={state.readMs}
          result={state.result}
        />
      );
    case "empty":
      return <NothingRead {...props} photo={state.photo} />;
    case "error":
      return <Failed {...props} error={state.error} photo={state.photo} />;
  }
}

/** The photo being worked on, letterboxed so a white receipt still shows an edge. */
export function PhotoFrame({
  photo,
  className,
  children,
  dim = false,
}: {
  photo: Photo;
  className?: string;
  children?: ReactNode;
  dim?: boolean;
}) {
  return (
    <div
      className={cn("flex justify-center rounded-lg bg-muted p-2 ring-1 ring-border", className)}
    >
      <div className="relative w-fit max-w-full overflow-hidden rounded-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL; next/image can't load it */}
        <img
          alt={photo.alt}
          className={cn("block h-auto max-h-60 w-auto max-w-full md:max-h-80", dim && "opacity-60")}
          src={photo.url}
        />
        {children}
      </div>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

function StageTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2
      className={cn("text-base font-semibold tracking-tight outline-none", className)}
      data-stage-title
      tabIndex={-1}
    >
      {children}
    </h2>
  );
}

function SampleLink({ onSample }: { onSample: () => void }) {
  return (
    <Button onClick={onSample} variant="ghost">
      <ReceiptText aria-hidden />
      Try a sample receipt
    </Button>
  );
}

function Warned({
  photo,
  issues,
  onChoose,
  onCamera,
  onReadAnyway,
}: StageProps & { photo: Photo; issues: PhotoIssue[] }) {
  const canRetake = photo.camera;
  // A second click would find no held photo and start the whole read again.
  const [reading, setReading] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <PhotoFrame photo={photo} />
      {/* The title takes focus, so the alert is not also a live region (one announcement). */}
      <Alert role={undefined} variant="warning">
        <TriangleAlert aria-hidden />
        <AlertTitle>
          <StageTitle className="text-sm font-medium">This photo may not read well</StageTitle>
        </AlertTitle>
        <AlertDescription>
          <p>{photoHint(issues, canRetake)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={canRetake ? onCamera : onChoose}>
              {canRetake ? "Retake photo" : "Choose another photo"}
            </Button>
            <Button
              disabled={reading}
              onClick={() => {
                setReading(true);
                onReadAnyway(photo);
              }}
              variant="outline"
            >
              Read it anyway
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function Preparing({
  photo,
  percent,
  onCancel,
}: {
  photo: Photo;
  percent: number;
  onCancel: () => void;
}) {
  const [slow, setSlow] = useState(false);
  const half = percent >= 50;
  useEffect(() => {
    if (half) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_DOWNLOAD_MS);
    return () => window.clearTimeout(timer);
  }, [half]);
  const starting = percent >= 100;
  return (
    <div className="flex flex-col gap-4">
      <PhotoFrame dim photo={photo} />
      <div className="flex flex-col gap-3">
        <Progress
          aria-valuetext={starting ? "Starting the reader" : `${percent} percent`}
          value={starting ? null : percent}
        >
          <ProgressLabel>
            {starting ? "Starting the reader" : "Getting the reader ready"}
          </ProgressLabel>
          {!starting && <ProgressValue />}
        </Progress>
        <p className="text-sm text-muted-foreground">
          One-time download. Next time it starts at once.
        </p>
        {slow && !half && (
          <p className="text-sm text-muted-foreground">
            This is taking a while on this connection. You can wait, or try again later.
          </p>
        )}
        <div className="flex justify-end">
          <Button onClick={onCancel} variant="ghost">
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

function Reading({ photo, onCancel }: { photo: Photo; onCancel: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_READ_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="flex flex-col gap-4">
      <PhotoFrame className="motion-reduce:ring-2 motion-reduce:ring-primary/40" photo={photo}>
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="reading-sweep" />
        </div>
      </PhotoFrame>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">Reading on this device…</p>
          {slow && (
            <p className="text-sm text-muted-foreground">Older phones can take up to 10 seconds.</p>
          )}
        </div>
        <Button onClick={onCancel} variant="ghost">
          Cancel
        </Button>
      </div>
    </div>
  );
}

function NothingRead({ photo, onChoose, onCamera, onSample }: StageProps & { photo: Photo }) {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <PhotoFrame className="w-full" photo={photo} />
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <ScanText aria-hidden className="size-5" />
      </span>
      <div className="flex max-w-md flex-col gap-2">
        <StageTitle>No text found</StageTitle>
        <p className="text-sm text-muted-foreground">
          We couldn&apos;t find any printed text in this photo. This reader handles English and
          other Latin-script receipts, in focus and in good light.
        </p>
        <p className="text-sm text-muted-foreground">
          A free account reads receipts with AI on our servers instead.{" "}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={SIGN_UP_HREF}
            prefetch={false}
          >
            Start free
          </Link>
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={photo.camera ? onCamera : onChoose}>Try another photo</Button>
        <SampleLink onSample={onSample} />
      </div>
    </div>
  );
}

function Failed({
  photo,
  error,
  onRetry,
  onChoose,
  onSample,
}: StageProps & { photo: Photo | null; error: ToolError }) {
  const copy = errorCopy(error, photo?.heic ?? false);
  return (
    <div className="flex flex-col gap-4">
      {photo && <PhotoFrame photo={photo} />}
      {/* The title takes focus, so the alert is not also announced as an alert. */}
      <Alert role={undefined} variant="destructive">
        <TriangleAlert aria-hidden />
        <AlertTitle>
          <StageTitle className="text-sm font-medium">{copy.title}</StageTitle>
        </AlertTitle>
        <AlertDescription>
          <p>{copy.body}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {error === "image" ? (
              <Button onClick={onChoose}>Choose another photo</Button>
            ) : (
              <Button onClick={onRetry}>Try again</Button>
            )}
            {error === "read" && (
              <Button onClick={onChoose} variant="outline">
                Choose another photo
              </Button>
            )}
          </div>
        </AlertDescription>
      </Alert>
      <div className="flex justify-center">
        <SampleLink onSample={onSample} />
      </div>
    </div>
  );
}

function Unsupported({ reason }: { reason: Unsupported }) {
  return (
    <Alert role={undefined}>
      <MonitorSmartphone aria-hidden />
      <AlertTitle>
        <StageTitle className="text-sm font-medium">
          This browser can&apos;t run the on-device reader
        </StageTitle>
      </AlertTitle>
      <AlertDescription>
        <p>{unsupportedLine(reason)}</p>
        <p>A free account reads receipts on our servers, so it works in this browser.</p>
        <Button asChild className="mt-1">
          <Link href={SIGN_UP_HREF} prefetch={false}>
            Start free
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function ToolFallback() {
  return (
    <Card className="mx-auto min-h-[22rem] max-w-3xl p-5" role="alert">
      <p className="text-sm">The reader couldn&apos;t start. Reload the page to try again.</p>
    </Card>
  );
}

/**
 * The tool inside an error boundary that reports nothing. No request carries the photo, its text or
 * its results, and a render error here could carry receipt text. Page counts and consented
 * analytics run as on the rest of the public site; browser Sentry is off on this path.
 */
export const ReceiptToCsvBoundary = catchError(ToolFallback);
