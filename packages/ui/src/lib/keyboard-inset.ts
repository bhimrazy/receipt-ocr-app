import { useSyncExternalStore } from "react";

type VisualViewportLike = Pick<VisualViewport, "height" | "offsetTop" | "scale">;

/**
 * How many CSS pixels of the layout viewport's bottom are hidden, in practice by the on-screen
 * keyboard: iOS (and Android's default `resizes-visual`) shrink only the visual viewport when it
 * opens, so `position: fixed; bottom: 0` ends up under it. 0 while pinch-zoomed, which also
 * shrinks the visual viewport.
 */
export function keyboardInset(layoutHeight: number, viewport: VisualViewportLike): number {
  if (viewport.scale > 1) return 0;
  const hidden = layoutHeight - viewport.height - viewport.offsetTop;
  return hidden >= 1 ? Math.round(hidden) : 0;
}

/** Below this something other than a keyboard covers the page's end, such as the browser's own bar. */
const KEYBOARD_PX = 80;

/** Whether the on-screen keyboard is up. Unlike the inset it stays true while iOS pans the page behind the keyboard. */
export function keyboardOpen(layoutHeight: number, viewport: VisualViewportLike): boolean {
  const { height, scale } = viewport;
  return keyboardInset(layoutHeight, { height, scale, offsetTop: 0 }) > KEYBOARD_PX;
}

function subscribe(onChange: () => void) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  viewport.addEventListener("resize", onChange);
  viewport.addEventListener("scroll", onChange);
  return () => {
    viewport.removeEventListener("resize", onChange);
    viewport.removeEventListener("scroll", onChange);
  };
}

const layoutHeight = () => document.documentElement.clientHeight;

function insetNow() {
  const viewport = window.visualViewport;
  return viewport ? keyboardInset(layoutHeight(), viewport) : 0;
}

function openNow() {
  const viewport = window.visualViewport;
  return viewport ? keyboardOpen(layoutHeight(), viewport) : false;
}

/** The current keyboardInset in px, kept live while the calling component is mounted. */
export function useKeyboardInset(): number {
  return useSyncExternalStore(subscribe, insetNow, () => 0);
}

/** keyboardOpen, kept live while the calling component is mounted. */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(subscribe, openNow, () => false);
}
