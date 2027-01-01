"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { signOutAndClearHint } from "@/lib/auth-client";
import { signedOutPath } from "@/lib/display-mode";
import { confirmLeave } from "./leave-guard";

/**
 * Sign out with a pending state, one request at a time, after the page's leave check (`LeaveGuard`). A failure is kept in `error`, and
 * `onError` gets it too (the app shell shows it as a toast). `onStay` runs when the user keeps the page at the leave check.
 */
export function useSignOut(onError?: (message: string) => void, onStay?: () => void) {
  const router = useRouter();
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    if (running.current) return;
    running.current = true;
    if (!(await confirmLeave("sign-out"))) {
      running.current = false;
      onStay?.();
      return;
    }
    setPending(true);
    setError(null);
    const result = await signOutAndClearHint();
    if (result.error) {
      running.current = false;
      setPending(false);
      setError(result.error);
      onError?.(result.error);
      return;
    }
    router.push(signedOutPath());
    router.refresh();
  }

  return { signOut, pending, error };
}
