"use client";

import { useEffect } from "react";
import { watchAppOpened } from "@/lib/app-opened";
import { recordAppOpened } from "@/lib/app-use-actions";
import { readSignals } from "@/lib/consent/state";
import { isStandaloneDisplay } from "@/lib/display-mode";

/** Tells the server the signed-in app was opened today; the server keeps one a day per user. */
export function AppOpened() {
  useEffect(() => {
    const signals = readSignals(navigator as Navigator & { globalPrivacyControl?: unknown });
    if (signals.gpc || signals.dnt) return;
    return watchAppOpened({
      isHidden: () => document.hidden,
      onVisibilityChange: (listener) => {
        document.addEventListener("visibilitychange", listener);
        return () => document.removeEventListener("visibilitychange", listener);
      },
      record: () => recordAppOpened(isStandaloneDisplay()),
      today: () => new Date().toISOString().slice(0, 10),
    });
  }, []);
  return null;
}
