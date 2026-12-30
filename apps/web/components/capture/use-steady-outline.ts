"use client";

import {
  createStabiliser,
  interpolate,
  snapQuad,
  type Detector,
  type Quad,
} from "@receipt-ocr/vision";
import { useEffect, useRef, useState, type RefObject } from "react";
import { liveFromSteady, type LiveOutline } from "@/lib/capture/edit-state";
import {
  containBox,
  createAnnouncer,
  HINTS,
  holdHint,
  SURE_ANNOUNCEMENT,
  wantedHint,
  type OutlineState,
  type ShownHint,
} from "@/lib/capture/outline-hint";
import { acquireOutlineDetector, OUTLINE_INTERVAL_MS } from "@/lib/capture/outline-detector";

/** Closer than this (share of the frame) the drawn outline counts as arrived. */
const ARRIVED = 0.0005;
/** Fade times from the design spec: first appearance and loss, and each half of a big move. */
const FADE_MS = 200;
const JUMP_FADE_MS = 120;

export type OutlineView = {
  /** The video's `object-contain` rectangle in the stage's CSS pixels. */
  box: { left: number; top: number; width: number; height: number };
  sure: boolean;
  /** Which detector drew the outline; exposed on the overlay for tests and measurement. */
  detector: Detector;
  visible: boolean;
  /** Transition time of `visible`; 0 under reduced motion. */
  fadeMs: number;
};

type Fade = { visible: boolean; fadeMs: number };
type Shown = { sure: boolean; detector: Detector };

/**
 * The viewfinder's receipt outline. Checks run a few times a second off the main thread (the
 * classical detector at once, gated by the corner model once it has loaded), the stabiliser
 * turns them into one steady quad, and the polygons are moved every animation frame
 * toward it (straight to it under reduced motion), so React only re-renders when the outline
 * appears, fades, or changes between sure and unsure. While `pausedRef` is true no frame is read,
 * and the outline stays as it is.
 */
export function useSteadyOutline(
  videoRef: RefObject<HTMLVideoElement | null>,
  stageRef: RefObject<HTMLElement | null>,
  active: boolean,
  pausedRef: RefObject<boolean>,
) {
  const svgRef = useRef<SVGSVGElement>(null);
  /** The last answered check, for the shutter. */
  const checkRef = useRef<{ steady: Parameters<typeof liveFromSteady>[0]; at: number } | null>(
    null,
  );
  const readLive = (): LiveOutline | null => {
    const check = checkRef.current;
    return check && liveFromSteady(check.steady, performance.now() - check.at);
  };
  const quietRef = useRef(() => {});
  const [mounted, setMounted] = useState<Shown | null>(null);
  const [fade, setFade] = useState<Fade>({ visible: false, fadeMs: FADE_MS });
  const [stage, setStage] = useState<{ w: number; h: number } | null>(null);
  const [video, setVideo] = useState<{ w: number; h: number } | null>(null);
  const [hint, setHint] = useState<{ text: string; visible: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!active || !el) return;
    const read = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [active, stageRef]);

  useEffect(() => {
    if (!active) return;
    // Shared with the review sheet, so its photos find the corner model already loaded.
    const { detector, release } = acquireOutlineDetector();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const announcer = createAnnouncer();
    let stabiliser: ReturnType<typeof createStabiliser> | null = null;
    let dims = "";
    let target: Quad | null = null;
    let drawn: Quad | null = null;
    let frame = 0;
    let last = 0;
    let stopped = false;
    let frozen = false;
    /** True from the outline appearing until its fade-out has finished. */
    let onScreen = false;
    let jumps = 0;
    let state: OutlineState = "searching";
    let stateSince = performance.now();
    let shown: ShownHint | null = null;
    let size = { w: 0, h: 0 };
    quietRef.current = () => {
      stateSince = performance.now();
      shown = null;
      setHint((prev) => (prev?.visible ? { ...prev, visible: false } : prev));
    };
    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    };
    let lossTimer = 0;

    const paint = (now: number) => {
      frame = 0;
      const svg = svgRef.current;
      if (!target || stopped) return;
      if (svg && !frozen) {
        const still = reduced.matches;
        drawn = still
          ? snapQuad(drawn, target, size.w, size.h)
          : interpolate(drawn, target, last ? now - last : 16);
        const points = drawn
          .map((p) => `${p.x * svg.clientWidth},${p.y * svg.clientHeight}`)
          .join(" ");
        svg.querySelectorAll("polygon").forEach((poly) => poly.setAttribute("points", points));
        if (still) return;
        last = now;
        const gap = Math.max(
          ...drawn.map((p, i) => Math.hypot(p.x - target![i]!.x, p.y - target![i]!.y)),
        );
        if (gap < ARRIVED) {
          drawn = target;
          last = 0;
          return;
        }
      }
      frame = requestAnimationFrame(paint);
    };
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const fadeTo = (visible: boolean, fadeMs: number) => {
      const ms = reduced.matches ? 0 : fadeMs;
      setFade((prev) =>
        prev.visible === visible && prev.fadeMs === ms ? prev : { visible, fadeMs: ms },
      );
    };

    const tick = async () => {
      const el = videoRef.current;
      if (stopped || !el || pausedRef.current || document.visibilityState !== "visible") return;
      const detection = await detector.detect(el);
      if (stopped || detection === undefined) return;
      const now = performance.now();
      const key = `${el.videoWidth}x${el.videoHeight}`;
      if (!stabiliser || key !== dims) {
        dims = key;
        stabiliser = createStabiliser({
          width: el.videoWidth,
          height: el.videoHeight,
        });
        size = { w: el.videoWidth, h: el.videoHeight };
        setVideo(size);
      }
      const steady = stabiliser.push(detection, now);
      checkRef.current = { steady, at: now };

      // Outline: appear, follow, fade on loss, fade across a big move.
      if (steady.quad) {
        window.clearTimeout(lossTimer);
        target = steady.quad;
        if (!onScreen) {
          onScreen = true;
          drawn = null;
          last = 0;
          jumps = steady.jumps;
          setMounted({ sure: steady.sure, detector: detection?.detector ?? "classical" });
          fadeTo(false, 0);
          later(() => fadeTo(true, FADE_MS), 32);
        } else {
          const by = detection?.detector ?? "classical";
          setMounted((prev) =>
            prev?.sure === steady.sure && prev.detector === by
              ? prev
              : { sure: steady.sure, detector: by },
          );
          fadeTo(true, FADE_MS);
        }
        if (steady.jumps !== jumps) {
          jumps = steady.jumps;
          frozen = true;
          fadeTo(false, JUMP_FADE_MS);
          later(
            () => {
              drawn = null;
              last = 0;
              frozen = false;
              fadeTo(true, JUMP_FADE_MS);
              kick();
            },
            reduced.matches ? 0 : JUMP_FADE_MS,
          );
        }
        kick();
      } else if (onScreen && target) {
        // Lost: fade out where it was, then forget the position. A quad that returns during
        // the fade glides back from there.
        target = null;
        fadeTo(false, FADE_MS);
        lossTimer = later(
          () => {
            if (target) return;
            onScreen = false;
            drawn = null;
            last = 0;
            setMounted(null);
          },
          reduced.matches ? 0 : FADE_MS,
        );
      }

      // Hint and announcement.
      const next: OutlineState = steady.quad ? (steady.sure ? "sure" : "tracking") : "searching";
      if (next !== state) {
        state = next;
        stateSince = now;
        // About an outline that is gone; the other hints keep their minimum time.
        if (shown?.text === HINTS.unsure) shown = null;
      }
      const wanted = wantedHint(state, now - stateSince, steady.steadyMs, shown?.text);
      // A hint has no place over a sure outline, but still fades out.
      shown = state === "sure" ? null : holdHint(shown, wanted, now);
      setHint((prev) =>
        shown
          ? prev?.text === shown.text && prev.visible
            ? prev
            : { text: shown.text, visible: true }
          : prev?.visible
            ? { text: prev.text, visible: false }
            : prev,
      );
      const said = announcer(state === "sure" ? SURE_ANNOUNCEMENT : wanted, now);
      if (said) {
        // Empty first, so a message repeated later is read again.
        setAnnouncement(null);
        later(() => setAnnouncement(said), 50);
      }
    };

    const timer = window.setInterval(() => void tick(), OUTLINE_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      timers.forEach((id) => window.clearTimeout(id));
      window.clearTimeout(lossTimer);
      if (frame) cancelAnimationFrame(frame);
      release();
      checkRef.current = null;
      quietRef.current = () => {};
      setMounted(null);
      setHint(null);
      setAnnouncement(null);
    };
  }, [active, videoRef, pausedRef]);

  const box = stage && video ? containBox(stage.w, stage.h, video.w, video.h) : null;
  const view: OutlineView | null =
    mounted && box ? { box, ...mounted, visible: fade.visible, fadeMs: fade.fadeMs } : null;
  /** Takes the hint away and starts its wait again: at the shutter it would read as a verdict. */
  const quietHint = () => quietRef.current();
  return { svgRef, readLive, box, view, hint, quietHint, announcement };
}
