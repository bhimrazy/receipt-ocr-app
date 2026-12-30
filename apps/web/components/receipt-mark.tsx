import { cn } from "@receipt-ocr/ui/lib/utils";
import { TriangleAlert } from "lucide-react";

/** What to check about a value, in the warning colour with an icon. */
export function Mark({ className, children, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("mt-1 flex items-start gap-1 font-sans text-xs text-warning", className)}
      {...props}
    >
      <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      {children}
    </span>
  );
}
