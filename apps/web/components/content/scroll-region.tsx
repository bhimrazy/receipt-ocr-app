"use client";

import { cn } from "@receipt-ocr/ui/lib/utils";

/**
 * A box that scrolls its own overflow. It becomes a named, focusable region only when its content
 * overflows on mount, so a keyboard user can scroll it, and a box that fits is not a dead tab stop.
 */
export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      ref={(node) => {
        if (!node) return;
        if (node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight) {
          node.tabIndex = 0;
          node.setAttribute("role", "region");
          node.setAttribute("aria-label", label);
        }
      }}
    >
      {children}
    </div>
  );
}
