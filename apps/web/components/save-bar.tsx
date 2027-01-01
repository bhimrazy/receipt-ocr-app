"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { useKeyboardInset } from "@receipt-ocr/ui/lib/keyboard-inset";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Verdict } from "@/lib/receipt-checks";

/** Below this something other than a keyboard covers the page's end, such as the browser's own bar. */
const KEYBOARD_PX = 80;

/**
 * Under the edit form, always in view: whether the numbers add up, beside Save. On phones it takes the tab bar's place
 * (styles.css), and sits above the keyboard without its buttons while that is up.
 */
export function SaveBar({
  verdict,
  saving,
  onCancel,
  children,
}: {
  verdict: Verdict;
  saving: boolean;
  onCancel: () => void;
  /** What went wrong, above the rest. */
  children?: React.ReactNode;
}) {
  const inset = useKeyboardInset();
  const keyboard = inset > KEYBOARD_PX;

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--keyboard-inset", `${inset}px`);
    // The keyboard may have covered the field it was opened for.
    if (keyboard) document.activeElement?.scrollIntoView({ block: "nearest" });
    return () => {
      root.style.removeProperty("--keyboard-inset");
    };
  }, [inset, keyboard]);

  const Icon = verdict.kind === "ok" ? CircleCheck : verdict.kind === "warn" ? TriangleAlert : null;
  return (
    <div
      aria-label="Save changes"
      className="z-50 border-border bg-background py-2.5 max-md:fixed max-md:inset-x-0 max-md:bottom-(--keyboard-inset,0px) max-md:border-t max-md:pr-[max(1rem,env(safe-area-inset-right))] max-md:pb-[calc(0.625rem+env(safe-area-inset-bottom))] max-md:pl-[max(1rem,env(safe-area-inset-left))] md:sticky md:bottom-[calc(1rem+var(--keyboard-inset,0px))] md:rounded-xl md:border md:bg-popover/95 md:pr-2.5 md:pl-4 md:shadow-2xl md:backdrop-blur"
      data-slot="save-bar"
      role="group"
    >
      {children}
      <div className="md:flex md:items-center md:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {Icon ? (
            <Icon
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-4 shrink-0",
                verdict.kind === "ok" ? "text-success" : "text-warning",
              )}
            />
          ) : null}
          <div className="min-w-0">
            <p className="text-sm font-medium">{verdict.title}</p>
            {verdict.detail ? (
              <p className="text-xs text-muted-foreground">{verdict.detail}</p>
            ) : null}
          </div>
        </div>
        <div
          className={cn(
            "flex gap-2 max-md:mt-2.5 md:flex-row-reverse",
            keyboard && "max-md:hidden",
          )}
        >
          <Button className="max-md:flex-1" disabled={saving} id={SAVE_ID} type="submit">
            {saving ? (
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            ) : null}
            Save changes
          </Button>
          <Button disabled={saving} onClick={onCancel} type="button" variant="outline">
            Cancel
          </Button>
        </div>
      </div>
      <Announced verdict={verdict} />
    </div>
  );
}

export const SAVE_ID = "save-changes";

/** Reads a new result out once typing pauses, not on every key, and not the one the form opened with. */
function Announced({ verdict }: { verdict: Verdict }) {
  const { title, detail } = verdict;
  const last = useRef(title);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (title === last.current) return;
    const timer = setTimeout(() => {
      last.current = title;
      setSaid(`${title}. ${detail}`);
    }, 1000);
    return () => clearTimeout(timer);
  }, [title, detail]);
  return (
    <p className="sr-only" role="status">
      {said}
    </p>
  );
}
