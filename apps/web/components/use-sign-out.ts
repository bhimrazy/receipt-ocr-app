"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { signOutAndClearHint } from "@/lib/auth-client";
import { signedOutPath } from "@/lib/display-mode";

/** Sign out with a pending state, one request at a time, and the failure kept for display. */
export function useSignOut() {
  const router = useRouter();
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    const result = await signOutAndClearHint();
    if (result.error) {
      running.current = false;
      setPending(false);
      setError(result.error);
      return;
    }
    router.push(signedOutPath());
    router.refresh();
  }

  return { signOut, pending, error };
}
