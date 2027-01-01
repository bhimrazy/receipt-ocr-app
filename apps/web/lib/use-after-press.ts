"use client";

import { useEffect, useRef } from "react";

/**
 * Runs something a blur wants to show, but never between a press and its release: a message that appears then moves the
 * button out from under the finger, and the click is lost.
 */
export function useAfterPress() {
  const pressed = useRef(false);
  const waiting = useRef<(() => void)[]>([]);

  useEffect(() => {
    // `mousedown` comes before the blur it causes, for a mouse and for a tap alike.
    const press = () => {
      pressed.current = true;
    };
    // After the click, which follows the release.
    const release = () =>
      setTimeout(() => {
        pressed.current = false;
        for (const run of waiting.current.splice(0)) run();
      }, 0);
    document.addEventListener("mousedown", press, true);
    document.addEventListener("mouseup", release, true);
    document.addEventListener("dragend", release, true);
    return () => {
      document.removeEventListener("mousedown", press, true);
      document.removeEventListener("mouseup", release, true);
      document.removeEventListener("dragend", release, true);
    };
  }, []);

  return (run: () => void) => {
    if (pressed.current) waiting.current.push(run);
    else run();
  };
}
