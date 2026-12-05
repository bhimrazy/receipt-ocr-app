import { isDetected, type EditState } from "@/lib/capture/edit-state";

/**
 * A dashed ghost of the detected outline inside the crop editor's SVG, shown while the crop is
 * somewhere else (a suggested outline starts on the whole photo). It is what "Reset to detected"
 * will do, and the same dashed look as the camera's not-sure outline.
 */
export function DetectedGhost({
  edit,
  width,
  height,
}: {
  edit: EditState;
  width: number;
  height: number;
}) {
  if (!edit.detected || isDetected(edit)) return null;
  const points = edit.detected.map((p) => `${p.x * width},${p.y * height}`).join(" ");
  return (
    <>
      <polygon
        className="fill-none stroke-background/60"
        points={points}
        strokeDasharray="8 6"
        strokeLinejoin="round"
        strokeWidth={3}
      />
      <polygon
        className="fill-none stroke-primary/70"
        points={points}
        strokeDasharray="8 6"
        strokeLinejoin="round"
        strokeWidth={1.5}
      />
    </>
  );
}
