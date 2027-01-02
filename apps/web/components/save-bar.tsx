"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { useKeyboardHeight, useKeyboardInset } from "@receipt-ocr/ui/lib/keyboard-inset";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Verdict } from "@/lib/receipt-checks";

/** Scrolls the field being edited into view; `under` the bar only if the bar covers it. */
function revealField(bar: HTMLElement, under = false) {
  const field = document.activeElement;
  if (!field || field === document.body || bar.contains(field)) return;
  const [at, over] = [field.getBoundingClientRect(), bar.getBoundingClientRect()];
  if (under && (at.bottom <= over.top || at.top >= over.bottom)) return;
  // Nearest, past the scroll padding in styles.css.
  field.scrollIntoView({ block: "nearest" });
}

const measure = (bar: HTMLElement) =>
  document.documentElement.style.setProperty("--save-bar-h", `${bar.offsetHeight}px`);

/**
 * Under the edit form, always in view: whether the numbers add up, beside Save. On phones it takes the tab bar's place
 * (styles.css), and sits above the keyboard without its buttons while that is up. Its height changes with what it says,
 * so it is measured for the page to keep clear of it.
 */
export function SaveBar({
  verdict,
  saving,
  savable = true,
  onCancel,
  children,
}: {
  verdict: Verdict;
  saving: boolean;
  /** False when saving again would fail, so something above is the button to press. */
  savable?: boolean;
  onCancel: () => void;
  /** What went wrong, above the rest. */
  children?: React.ReactNode;
}) {
  const inset = useKeyboardInset();
  const keyboardHeight = useKeyboardHeight();
  const keyboard = keyboardHeight > 0;
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--keyboard-inset", `${inset}px`);
    root.style.setProperty("--keyboard-h", `${keyboardHeight}px`);
    return () => {
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("--keyboard-h");
    };
  }, [inset, keyboardHeight]);

  // With each render too: a refused save scrolls to a field as its message appears, before the observer runs.
  useLayoutEffect(() => {
    if (bar.current) measure(bar.current);
  });
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (!bar.current) return;
      measure(bar.current);
      revealField(bar.current, true);
    });
    observer.observe(bar.current!, { box: "border-box" });
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--save-bar-h");
    };
  }, []);

  // Only as the keyboard opens, over the field it was opened for: after that the page is the person's to scroll.
  useEffect(() => {
    if (keyboard && bar.current) revealField(bar.current);
  }, [keyboard]);

  const Icon = verdict.kind === "ok" ? CircleCheck : verdict.kind === "warn" ? TriangleAlert : null;
  return (
    <div
      aria-label="Save changes"
      className="z-50 border-border bg-background py-2.5 max-md:fixed max-md:inset-x-0 max-md:bottom-(--keyboard-inset,0px) max-md:border-t max-md:pr-[max(1rem,env(safe-area-inset-right))] max-md:pb-[calc(0.625rem+env(safe-area-inset-bottom))] max-md:pl-[max(1rem,env(safe-area-inset-left))] md:sticky md:bottom-[calc(1rem+var(--keyboard-inset,0px))] md:rounded-xl md:border md:bg-popover/95 md:pr-2.5 md:pl-4 md:shadow-2xl md:backdrop-blur"
      data-slot="save-bar"
      ref={bar}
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
          <Button
            className="max-md:flex-1"
            disabled={saving}
            id={SAVE_ID}
            type="submit"
            variant={savable ? "default" : "outline"}
          >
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
