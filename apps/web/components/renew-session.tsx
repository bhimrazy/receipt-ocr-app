"use client";

import { useEffect } from "react";
import { authClient } from "@/lib/auth-client";
import { watchRenewal } from "@/lib/session-renewal";

/**
 * Renews the session from the browser, because a page render can't set the cookie. With
 * `deferSessionRefresh` (lib/auth.ts) this POST is the only thing that renews one.
 */
export function RenewSession({ dueInMs }: { dueInMs: number }) {
  useEffect(
    () =>
      watchRenewal({
        dueInMs,
        isHidden: () => document.hidden,
        onVisibilityChange: (listener) => {
          document.addEventListener("visibilitychange", listener);
          return () => document.removeEventListener("visibilitychange", listener);
        },
        renew: async () => {
          const { error } = await authClient.$fetch("/get-session", { method: "POST", body: {} });
          if (error) throw new Error("Session not renewed");
        },
      }),
    [dueInMs],
  );
  return null;
}
