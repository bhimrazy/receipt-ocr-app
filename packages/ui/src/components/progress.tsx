"use client";

import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { cn } from "@receipt-ocr/ui/lib/utils";

/**
 * A determinate bar (`role="progressbar"`), or an indeterminate one when `value` is null. Label
 * it with `ProgressLabel` inside it, or `aria-label`. The fill moves linearly so a stream of small
 * updates reads as steady progress; reduced motion drops the transition and the shimmer.
 */
function Progress({ className, children, ...props }: ProgressPrimitive.Root.Props) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-2", className)}
      {...props}
    >
      {children}
      <ProgressPrimitive.Track
        data-slot="progress-track"
        className="relative h-1.5 w-full basis-full overflow-hidden rounded-full bg-muted"
      >
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className="block rounded-full bg-primary transition-[width] duration-200 ease-linear motion-reduce:transition-none data-indeterminate:absolute data-indeterminate:inset-y-0 data-indeterminate:w-1/3 data-indeterminate:animate-[progress-shimmer_2s_ease-in-out_infinite] motion-reduce:data-indeterminate:w-full motion-reduce:data-indeterminate:animate-none"
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  );
}

function ProgressLabel({ className, ...props }: ProgressPrimitive.Label.Props) {
  return (
    <ProgressPrimitive.Label
      data-slot="progress-label"
      className={cn("text-sm font-medium", className)}
      {...props}
    />
  );
}

/** The value as text (a percent by default), in tabular figures so it doesn't jitter. */
function ProgressValue({ className, ...props }: ProgressPrimitive.Value.Props) {
  return (
    <ProgressPrimitive.Value
      data-slot="progress-value"
      className={cn("ml-auto font-mono text-xs tabular-nums text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Progress, ProgressLabel, ProgressValue };
