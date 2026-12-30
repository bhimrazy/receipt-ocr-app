"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Camera, Check, Flashlight, FlashlightOff, Loader2, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { batchFullMessage } from "@/lib/capture/batch-limit";
import {
  cameraProblem,
  cameraProblemMessage,
  framePoster,
  isStandalone,
  openCamera,
  painted,
  setTorch,
  stopStream,
  takePhoto,
  torchState,
  watchTrack,
  type CameraProblem,
} from "@/lib/capture/camera";
import type { LiveOutline } from "@/lib/capture/edit-state";
import { hasFrame } from "@/lib/capture/video-frame";
import { FullScreen } from "./full-screen";
import { OutlineHint, OutlineOverlay } from "./outline-overlay";
import { useSteadyOutline } from "./use-steady-outline";

/** A photo from the shutter, with the outline the viewfinder showed at that moment (null: none). */
export type CapturedShot = { blob: Blob; live: LiveOutline | null; poster?: string };
type Shot = CapturedShot & { id: string; url: string };

const FLASH_MS = 120;
const NOT_READY = "Camera not ready, try again";
const NOT_READY_MS = 3000;

/**
 * Full-screen camera: tap the shutter for each receipt, then Done. The stream stops when the
 * sheet closes, when the page is hidden and when the panel unmounts (leaving the page).
 */
export default function CameraSheet({
  room,
  batchMax,
  onDone,
  onClose,
  onFallback,
  retaking = false,
  leaving = false,
  onShown,
}: {
  /** Shots still allowed in this batch. */
  room: number;
  batchMax: number;
  onDone: (shots: CapturedShot[]) => void;
  onClose: () => void;
  /** Opens the phone's own camera app (file input with `capture`). */
  onFallback: () => void;
  /** One photo is taken in place of another: it goes straight back to the review. */
  retaking?: boolean;
  /** Done was pressed and the review is opening over this sheet; it is inert until unmounted. */
  leaving?: boolean;
  /** The sheet has finished fading in (on Retake, over the review). */
  onShown?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shutterRef = useRef<HTMLButtonElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runRef = useRef(0);
  const unwatchRef = useRef<(() => void) | null>(null);
  /** The camera was reopened for being interrupted and has given no picture since. */
  const reopenedRef = useRef(false);
  const [status, setStatus] = useState<"starting" | "live" | "problem">("starting");
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [torch, setTorchState] = useState({ supported: false, on: false });
  const stageRef = useRef<HTMLDivElement>(null);
  // Set at the tap: a second tap is ignored and the outline checks stop competing for the frame.
  const capturingRef = useRef(false);
  // After Done, `room` already counts these photos.
  const full = !leaving && shots.length >= room;
  const { svgRef, readLive, box, view, hint, quietHint, announcement } = useSteadyOutline(
    videoRef,
    stageRef,
    status === "live" && !full && !leaving,
    capturingRef,
  );
  const [capturing, setCapturing] = useState(false);
  const [flash, setFlash] = useState(false);
  const [notReady, setNotReady] = useState(false);
  const notReadyTimer = useRef(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const askingRef = useRef(false);
  useEffect(() => {
    askingRef.current = confirmDiscard;
  }, [confirmDiscard]);
  const finished = useRef(false);
  // The review's code is fetched while the camera is open, so it is usually ready at Done; a
  // miss shows a spinner on Done once the wait is long enough to notice.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    void import("./review-sheet");
  }, []);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  /** Stops the camera; touches no React state, so effects and handlers can both call it. */
  const stop = useCallback(() => {
    runRef.current++;
    unwatchRef.current?.();
    unwatchRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const start = useCallback(
    function open(): Promise<void> {
      stop();
      const run = runRef.current;
      const stale = () => run !== runRef.current;
      return openCamera()
        .then(async (stream) => {
          // Closed or hidden while the permission prompt was up.
          if (stale()) return stopStream(stream);
          streamRef.current = stream;
          const video = videoRef.current;
          const track = stream.getVideoTracks()[0];
          const ready = () => {
            reopenedRef.current = false;
            setTorchState(torchState(track));
            setProblem(null);
            setStatus("live");
          };
          // Unplugged, taken by another app, or revoked.
          const ended = () => {
            stop();
            setProblem("ended");
            setStatus("problem");
          };
          // Watched before play(), which may never answer while the camera is interrupted.
          if (track) {
            unwatchRef.current = watchTrack(track, {
              ended,
              lost: () => setStatus("starting"),
              back: () => {
                if (video) {
                  // Attached again: iOS can keep the picture black or the wrong size otherwise.
                  video.srcObject = null;
                  video.srcObject = stream;
                  video.play().catch(() => {});
                }
                ready();
              },
              stuck: () => {
                // Reopened once already: something else has the camera, so the user decides.
                if (reopenedRef.current) return ended();
                reopenedRef.current = true;
                void open();
              },
            });
          }
          if (video) {
            video.srcObject = stream;
            // iOS needs muted + playsInline to play inline; play() can reject if interrupted.
            await video.play().catch(() => {});
          }
          // Closed, hidden or restarted while play() was pending; `stop` has the stream.
          if (stale() || track?.muted) return;
          ready();
        })
        .catch((error: unknown) => {
          if (stale()) return;
          setProblem(cameraProblem(error));
          setStatus("problem");
        });
    },
    [stop],
  );

  function restart() {
    setStatus("starting");
    void start();
  }

  useEffect(() => {
    finished.current = false;
    void start();
    // iOS (standalone apps especially) leaves a black stream after a switch away: reopen it.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stop();
        setStatus("starting");
      } else if (!finished.current) void start();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      // Closed while a retake was still encoding: the old photo stays.
      finished.current = true;
      stop();
    };
  }, [start, stop]);

  // Object URLs for the tray live until the sheet unmounts.
  const shotsRef = useRef(shots);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);
  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  async function capture() {
    const video = videoRef.current;
    if (!video || full || capturingRef.current || status !== "live") return;
    window.clearTimeout(notReadyTimer.current);
    setNotReady(false);
    capturingRef.current = true;
    setCapturing(true);
    // Shown at the tap, not after the encode, which takes most of a second on a phone.
    setFlash(hasFrame(video));
    // The steady outline at the tap, not whatever the next check finds.
    const live = readLive();
    quietHint();
    try {
      // Reading the frame holds the page, up to a second on a phone, so the flash goes first.
      await painted();
      window.setTimeout(() => setFlash(false), FLASH_MS);
      const taking = takePhoto(video);
      const poster = framePoster(video);
      const { blob, thumb, retried } = await taking;
      const shot = {
        id: crypto.randomUUID(),
        blob,
        live: retried ? null : live,
        // The frame at the tap was blank too.
        poster: retried ? framePoster(video) : poster,
        url: URL.createObjectURL(thumb),
      };
      setShots((current) => [...current, shot]);
      // Not behind Close's question: keeping the photo there hands it over.
      if (retaking && !askingRef.current) finish([shot]);
    } catch {
      // Close was asking about this photo alone, and there is nothing left to discard.
      if (shots.length === 0) setConfirmDiscard(false);
      setNotReady(true);
      notReadyTimer.current = window.setTimeout(() => setNotReady(false), NOT_READY_MS);
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }

  function removeShot(id: string) {
    // Its remove button goes with the last photo; otherwise the one before takes its place.
    if (shots.length === 1) shutterRef.current?.focus();
    setShots((current) => {
      const shot = current.find((s) => s.id === id);
      if (shot) URL.revokeObjectURL(shot.url);
      return current.filter((s) => s.id !== id);
    });
  }

  function finish(taken: Shot[]) {
    if (finished.current) return;
    finished.current = true;
    stop();
    onDone(taken.map(({ blob, live, poster }) => ({ blob, live, poster })));
  }

  // The photo being saved counts too: closing would lose it.
  const unsaved = shots.length + (capturing ? 1 : 0);

  function requestClose() {
    if (unsaved > 0) setConfirmDiscard(true);
    else {
      stop();
      onClose();
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torch.on;
    if (await setTorch(track, next)) setTorchState({ supported: true, on: next });
  }

  const standalone = isStandalone();
  const latest = shots.at(-1);
  const fullMessage = full && !retaking ? batchFullMessage(batchMax) : null;
  const notice = notReady ? NOT_READY : fullMessage;

  return (
    <FullScreen
      // Pinned dark in either theme: a photo context, like the native camera.
      className="dark bg-background text-foreground"
      initialFocus={shutterRef}
      inert={leaving}
      onClose={requestClose}
      onShown={onShown}
      open
      title="Camera"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <Button
          aria-label="Close camera"
          className="text-foreground hover:bg-wash hover:text-foreground"
          onClick={requestClose}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" />
        </Button>
        <p aria-live="polite" className="font-mono text-sm tabular-nums">
          {shots.length} {shots.length === 1 ? "photo" : "photos"}
        </p>
        {torch.supported ? (
          <Button
            aria-label="Torch"
            aria-pressed={torch.on}
            className="text-foreground hover:bg-wash hover:text-foreground"
            onClick={toggleTorch}
            size="icon"
            variant="ghost"
          >
            {torch.on ? <Flashlight aria-hidden="true" /> : <FlashlightOff aria-hidden="true" />}
          </Button>
        ) : (
          <span className="size-11" />
        )}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden" ref={stageRef}>
        <video
          aria-label="Camera preview"
          autoPlay
          className="absolute inset-0 size-full object-contain"
          muted
          playsInline
          ref={videoRef}
        />
        {leaving && latest?.poster ? (
          // The camera has stopped: its last picture fills in until the review is over it.
          // eslint-disable-next-line @next/next/no-img-element -- a local data: URL
          <img
            alt=""
            className="absolute inset-0 size-full object-contain"
            data-testid="last-photo"
            decoding="sync"
            src={latest.poster}
          />
        ) : null}
        {view ? <OutlineOverlay svgRef={svgRef} view={view} /> : null}
        <OutlineHint hint={notice ? { text: notice, visible: true } : hint} />
        <span aria-live="polite" className="sr-only" role="status">
          {notice ?? announcement}
        </span>
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute bg-foreground opacity-0 transition-opacity duration-100 motion-reduce:transition-none",
            // At once, not faded in: the page may be held right after its first paint.
            flash && "opacity-60 transition-none",
          )}
          data-testid="shutter-flash"
          // The picture only; the whole stage until its place is known.
          style={box ?? { inset: 0 }}
        />
        <p
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-foreground/80"
          role="status"
        >
          {status === "starting" ? (
            <>
              <Loader2
                aria-hidden="true"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
              Starting the camera…
            </>
          ) : null}
        </p>
        {status === "problem" && problem ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center"
            role="alert"
          >
            <p className="max-w-sm text-sm text-foreground/90">
              {cameraProblemMessage(problem, standalone)}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              {problem !== "missing" && problem !== "insecure" && problem !== "unsupported" ? (
                <Button onClick={restart} variant="outline">
                  <RotateCcw aria-hidden="true" />
                  Try again
                </Button>
              ) : null}
              <Button
                onClick={() => {
                  stop();
                  onFallback();
                }}
              >
                <Camera aria-hidden="true" />
                Use the camera app
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {/* As tall as the shutter from the first photo to the last, so the picture never changes size. */}
      <div className="grid grid-cols-3 items-center px-4 pt-3 pb-4">
        <div>
          {latest ? (
            <div className="relative w-fit">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL */}
              <img
                alt={`Photo ${shots.length}`}
                className="h-16 w-12 rounded-md border border-foreground/30 object-cover"
                src={latest.url}
              />
              <button
                aria-label={`Remove photo ${shots.length}`}
                className="absolute -top-3 -right-3 flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => removeShot(latest.id)}
                type="button"
              >
                <span className="flex size-6 items-center justify-center rounded-full bg-background/80 text-foreground ring-1 ring-foreground/40">
                  <X aria-hidden="true" className="size-3.5" />
                </span>
              </button>
            </div>
          ) : null}
        </div>
        <button
          // Not `disabled`, which would drop keyboard focus at every shot.
          aria-disabled={full || status !== "live" || capturing}
          aria-label="Take photo"
          className="mx-auto flex size-18 items-center justify-center rounded-full border-4 border-foreground/90 outline-none focus-visible:ring-4 focus-visible:ring-ring aria-disabled:opacity-40"
          onClick={() => void capture()}
          ref={shutterRef}
          type="button"
        >
          <span className="size-14 rounded-full bg-foreground transition-transform active:scale-90 motion-reduce:transition-none" />
        </button>
        <div className="flex justify-end">
          <Button
            aria-busy={leaving && slow ? true : undefined}
            disabled={shots.length === 0 || capturing}
            onClick={() => finish(shots)}
          >
            {leaving && slow ? (
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            ) : (
              <Check aria-hidden="true" />
            )}
            Done
            {shots.length > 0 ? (
              <span className="font-mono tabular-nums">({shots.length})</span>
            ) : null}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        cancelLabel="Keep them"
        confirmLabel="Discard"
        description={`The ${unsaved === 1 ? "photo you took isn't" : `${unsaved} photos you took aren't`} saved anywhere else.`}
        destructive
        onConfirm={() => {
          finished.current = true;
          setConfirmDiscard(false);
          stop();
          onClose();
        }}
        onOpenChange={(open) => {
          setConfirmDiscard(open);
          if (!open && retaking && shots.length > 0) finish(shots);
        }}
        open={confirmDiscard}
        title={`Discard ${unsaved === 1 ? "this photo" : `${unsaved} photos`}?`}
      />
    </FullScreen>
  );
}
