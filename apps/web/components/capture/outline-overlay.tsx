import { cn } from "@receipt-ocr/ui/lib/utils";
import type { RefObject } from "react";
import type { OutlineView } from "./use-steady-outline";

const DASH = "8 6";
/** Cross-fade between the dashed (not sure) and solid (sure) layers. */
const LAYER_FADE = "transition-opacity duration-150 ease-out motion-reduce:transition-none";

/**
 * The outline in CSS pixels over the video's `object-contain` rectangle. A dark band sits under
 * the emerald line so it holds on white paper; dashed means "not sure", solid with a faint fill
 * means sure. The hook writes every polygon's `points` each animation frame.
 */
export function OutlineOverlay({
  svgRef,
  view,
}: {
  svgRef: RefObject<SVGSVGElement | null>;
  view: OutlineView;
}) {
  const { box, sure, detector, visible, fadeMs } = view;
  return (
    <svg
      aria-hidden="true"
      data-detector={detector}
      className="pointer-events-none absolute transition-opacity ease-out motion-reduce:transition-none"
      height={box.height}
      ref={svgRef}
      style={{
        left: box.left,
        top: box.top,
        opacity: visible ? 1 : 0,
        transitionDuration: `${fadeMs}ms`,
      }}
      viewBox={`0 0 ${box.width} ${box.height}`}
      width={box.width}
    >
      <g className={cn(LAYER_FADE, sure ? "opacity-0" : "opacity-100")}>
        <polygon
          className="fill-none stroke-background/80"
          strokeDasharray={DASH}
          strokeLinejoin="round"
          strokeWidth={4}
        />
        <polygon
          className="fill-none stroke-primary"
          strokeDasharray={DASH}
          strokeLinejoin="round"
          strokeWidth={2}
        />
      </g>
      <g className={cn(LAYER_FADE, sure ? "opacity-100" : "opacity-0")}>
        <polygon className="fill-primary/10 stroke-none" />
        <polygon
          className="fill-none stroke-background/80"
          strokeLinejoin="round"
          strokeWidth={5}
        />
        <polygon className="fill-none stroke-primary" strokeLinejoin="round" strokeWidth={3} />
      </g>
    </svg>
  );
}

/** One line above the viewfinder, centred 12 px below the top bar; it fades with its text kept. */
export function OutlineHint({ hint }: { hint: { text: string; visible: boolean } | null }) {
  if (!hint) return null;
  return (
    <p
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute top-3 left-1/2 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-full bg-background/80 px-3 py-1.5 text-center text-sm text-foreground backdrop-blur-sm transition-opacity duration-150 motion-reduce:transition-none",
        hint.visible ? "opacity-100" : "opacity-0",
      )}
    >
      {hint.text}
    </p>
  );
}
