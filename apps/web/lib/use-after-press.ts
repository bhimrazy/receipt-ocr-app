"use client";

import { useEffect, useState } from "react";

/** What ends a press. Some never send a `mouseup`: a menu that opens, a drag, a switch to another window. */
const PAGE_ENDS = ["mouseup", "dragend", "pointercancel", "contextmenu"];

/** Holds back what it is given while the primary button is down, and runs it after the click that follows. */
export function createPress() {
  let pressed = false;
  let waiting: (() => void)[] = [];

  // `mousedown` comes before the blur it causes, for a mouse and for a tap alike.
  const press = (event: Event) => {
    if ((event as MouseEvent).button === 0) pressed = true;
  };
  // After the click, which follows the release.
  const release = () =>
    setTimeout(() => {
      pressed = false;
      const ready = waiting;
      waiting = [];
      for (const run of ready) run();
    }, 0);

  return {
    after(run: () => void) {
      if (pressed) waiting.push(run);
      else run();
    },
    listen(page: EventTarget, view: EventTarget) {
      page.addEventListener("mousedown", press, true);
      for (const end of PAGE_ENDS) page.addEventListener(end, release, true);
      view.addEventListener("blur", release);
      return () => {
        page.removeEventListener("mousedown", press, true);
        for (const end of PAGE_ENDS) page.removeEventListener(end, release, true);
        view.removeEventListener("blur", release);
      };
    },
  };
}

/**
 * Runs something a blur wants to show, but never between a press and its release: a message that appears then moves the
 * button out from under the finger, and the click is lost.
 */
export function useAfterPress() {
  const [press] = useState(createPress);
  useEffect(() => press.listen(document, window), [press]);
  return press.after;
}
