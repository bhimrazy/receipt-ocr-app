import { useRouter } from "next/navigation";
import { useRef } from "react";

/**
 * Opens Home in whichever workspace is next, after the current one was left or deleted. Its card
 * goes away with the page, so `focusRef` is where the closing dialog puts focus instead.
 */
export function useGoHome() {
  const router = useRouter();
  const focusRef = useRef<HTMLElement | null>(null);

  function goHome() {
    focusRef.current = document.getElementById("main-content");
    router.push("/app");
    // The layout stays mounted across the push; this re-renders its switcher.
    router.refresh();
  }

  return { focusRef, goHome };
}
