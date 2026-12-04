import type { PhotoIssue } from "@receipt-ocr/vision";
import { editFromDetection } from "@/lib/capture/edit-state";
import { warnedIssues } from "@/lib/capture/photo-check";
import { checkOnBitmap, detectOnBitmap } from "@/lib/capture/render";

/**
 * The photo check the capture flow runs, on the receipt's outline when one is found and on the
 * whole photo otherwise, reduced to the issues worth a warning. It only warns: a check that throws
 * (a canvas the browser refuses) reports nothing rather than stopping the read. Browser only.
 */
export function photoWarnings(bitmap: ImageBitmap): PhotoIssue[] {
  try {
    const edit = editFromDetection(detectOnBitmap(bitmap), null);
    // No crop on this page (D3), so "drag the corners" advice would point at nothing.
    return warnedIssues(checkOnBitmap(bitmap, edit).issues).filter(
      (issue) => issue !== "no_outline",
    );
  } catch {
    return [];
  }
}
