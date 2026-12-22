"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isBottomHeld } from "@/lib/bottom-slot";
import {
  browserStores,
  mayNudge,
  NUDGE_TIMING,
  nearEnd,
  type Nudge,
  nudgeFor,
  nudgeStep,
  previewNudge,
  recordShown,
} from "@/lib/support-nudge";

/** Text entry has focus; a radio, checkbox or button doesn't count. */
const isTyping = () =>
  document.activeElement?.matches(
    "textarea, select, [contenteditable='true'], input:not([type=radio], [type=checkbox], [type=button], [type=submit], [type=reset], [type=range])",
  ) ?? false;

/**
 * Schedules the page's note (rules in lib/support-nudge.ts). `busy` says whether it must wait: the
 * panel or the phone menu is open, or the launcher is hidden. `hide` fades the note out without
 * resting it; `leaving` is true during the fade.
 */
export function useSupportNudge(pathname: string, enabled: boolean, busy: () => boolean) {
  const [note, setNote] = useState<{ nudge: Nudge; leaving: boolean } | null>(null);
  const noteRef = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setNote((now) => (now && !still ? { ...now, leaving: true } : null));
  }, []);

  useEffect(() => {
    const page = enabled ? nudgeFor(pathname) : null;
    if (!page) return;
    const pageNote = { nudge: page, leaving: false };
    // A preview shows half a second after load, whatever the timing and memory say.
    const preview = previewNudge(window.location);
    if (!preview && !mayNudge(browserStores())) return;

    let timer = 0;
    const startedAt = Date.now();
    const arm = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(fire, ms);
    };
    const onScroll = () => {
      if (Date.now() - startedAt < NUDGE_TIMING.endAfterMs) return;
      const { scrollHeight } = document.documentElement;
      if (nearEnd(window.scrollY, scrollHeight, window.innerHeight)) {
        window.removeEventListener("scroll", onScroll);
        fire();
      }
    };
    // Only time spent looking at the page counts.
    const onVisibility = () => {
      if (document.visibilityState === "visible") arm(NUDGE_TIMING.afterMs);
      else window.clearTimeout(timer);
    };
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // A note doesn't follow the visitor to the next page.
    const leave = () => {
      stop();
      setNote(null);
    };
    function fire() {
      const step = nudgeStep({
        preview,
        allowed: mayNudge(browserStores()),
        visible: document.visibilityState === "visible",
        busy: busy(),
        crowded: isTyping() || isBottomHeld("cookie-banner") || isBottomHeld("install-sheet"),
      });
      if (step === "stop") return stop();
      if (step === "retry") return arm(preview ? 500 : NUDGE_TIMING.retryMs);
      if (step === "wait") return;
      stop();
      if (!preview) recordShown();
      setNote(pageNote);
    }

    if (document.visibilityState === "visible") arm(preview ? 500 : NUDGE_TIMING.afterMs);
    if (preview) return leave;
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return leave;
  }, [pathname, enabled, busy]);

  // It leaves on its own; while the pointer or focus is on it, it checks again later.
  const leaving = note?.leaving ?? false;
  const showing = note !== null && !leaving;
  useEffect(() => {
    if (!showing) return;
    let timer = 0;
    const check = () => {
      if (noteRef.current?.matches(":hover, :focus-within"))
        timer = window.setTimeout(check, NUDGE_TIMING.holdMs);
      else hide();
    };
    timer = window.setTimeout(check, NUDGE_TIMING.showMs);
    return () => window.clearTimeout(timer);
  }, [showing, hide]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setNote(null), NUDGE_TIMING.fadeMs);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  return { nudge: note?.nudge ?? null, leaving, noteRef, hide };
}
