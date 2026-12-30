import type { Quad } from "@receipt-ocr/vision";
import { liveFromSteady, type LiveOutline } from "./edit-state";

type Steady = Parameters<typeof liveFromSteady>[0];

/**
 * The viewfinder's outline for the shutter, with the age of the last frame it was found in. A check
 * can take a second on a slow phone, so the age counts from the start of the check, just before its
 * frame is read; and a check that found nothing leaves it alone, because the steady outline
 * outlives those for a moment.
 */
export function createLiveOutline() {
  let steady: Steady | null = null;
  let foundAt = 0;
  return {
    /** Call before a check reads its frame, and the returned function with its answer. */
    startCheck() {
      const readAt = performance.now();
      return (next: Steady, found: Quad | null | undefined) => {
        steady = next;
        if (found) foundAt = readAt;
      };
    },
    read: (): LiveOutline | null => steady && liveFromSteady(steady, performance.now() - foundAt),
    clear() {
      steady = null;
    },
  };
}
