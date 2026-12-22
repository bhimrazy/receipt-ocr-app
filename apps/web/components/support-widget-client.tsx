"use client";

import { cn } from "@receipt-ocr/ui/lib/utils";
import { MessageCircle, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { BrandMark } from "@/components/brand";
import { useHoldBottom } from "@/lib/bottom-slot";
import {
  SUPPORT_OPEN_EVENT,
  type SupportOpenDetail,
  type SupportTopic,
} from "@/lib/support-widget";

const loadPanel = () => import("@/components/support-panel");
// The form, its fields and Turnstile load on first open, not with the page.
type PanelComponent = ComponentType<
  React.ComponentProps<typeof import("@/components/support-panel").default>
>;

/** Below Tailwind's `lg`, where the launcher sits over page content rather than in the margin. */
const NARROW = "(width < 64rem)";

/** Focused phone flows in the app where the launcher would sit on the task. */
const QUIET_IN_APP = new Set(["/app/upload"]);

/**
 * Opens only when the visitor asks (the launcher, the menus' Help and feedback, Report a problem);
 * it never opens itself. `inApp` makes the launcher smaller and hides it below `md` on the Scan
 * page, and at every width while a receipt selection bar shows. With `hideOver`, the closed launcher hides below `lg`
 * while the element with that id is on screen.
 */
export function SupportWidgetClient({
  email,
  inApp = false,
  hideOver,
}: {
  email?: string;
  inApp?: boolean;
  hideOver?: string;
}) {
  const pathname = usePathname();
  const quiet = inApp && QUIET_IN_APP.has(pathname);
  const [Panel, setPanel] = useState<PanelComponent | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [topic, setTopic] = useState<SupportTopic>("getting-started");
  const [receiptId, setReceiptId] = useState<string | undefined>();
  // Starts hidden so the launcher doesn't flash over the hero before the observer reports.
  const [over, setOver] = useState(Boolean(hideOver));
  const launcherRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // An open panel keeps the install sheet away.
  useHoldBottom("support", open);

  const openWidget = useCallback((detail: SupportOpenDetail = {}) => {
    if (detail.topic) setTopic(detail.topic);
    setReceiptId(detail.receiptId);
    returnFocusRef.current =
      detail.returnFocus ?? (document.activeElement as HTMLElement | null) ?? launcherRef.current;
    setOpened(true);
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    (returnFocusRef.current ?? launcherRef.current)?.focus();
  }, []);

  // Loaded on first open (a failed fetch, offline or a stale deploy, shows a retry, not an error page).
  useEffect(() => {
    if (!opened) return;
    let live = true;
    loadPanel().then(
      (mod) => live && setPanel(() => mod.default),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [opened, attempt]);

  useEffect(() => {
    const target = hideOver ? document.getElementById(hideOver) : null;
    if (!target) return;
    const narrow = window.matchMedia(NARROW);
    let inView = true;
    const sync = () => setOver(inView && narrow.matches);
    const observer = new IntersectionObserver((entries) => {
      inView = entries.at(-1)!.isIntersecting;
      sync();
    });
    observer.observe(target);
    narrow.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      narrow.removeEventListener("change", sync);
    };
  }, [hideOver]);
  const hidden = over && !open;

  useEffect(() => {
    const onOpen = (event: Event) => openWidget((event as CustomEvent<SupportOpenDetail>).detail);
    window.addEventListener(SUPPORT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(SUPPORT_OPEN_EVENT, onOpen);
  }, [openWidget]);

  return (
    <div
      data-over-hero={hidden || undefined}
      className="fixed right-[max(0.5rem,env(safe-area-inset-right))] bottom-[calc(var(--site-bottom-inset,0px)+max(0.5rem+var(--app-bottom-inset,0px),env(safe-area-inset-bottom)))] z-40 flex flex-col items-end gap-3 transition motion-reduce:transition-none sm:right-5 sm:bottom-[calc(var(--site-bottom-inset,0px)+1.25rem)] max-lg:data-[over-hero]:pointer-events-none max-lg:data-[over-hero]:translate-y-2 max-lg:data-[over-hero]:opacity-0"
    >
      {opened ? (
        failed ? (
          <div
            role="alert"
            className="w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-card p-4 text-sm text-card-foreground shadow-lg"
            hidden={!open}
          >
            <p>Couldn&apos;t load the form{email ? <> — email us at {email}</> : null}.</p>
            <button
              type="button"
              className="mt-2 font-medium underline underline-offset-2"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </div>
        ) : Panel ? (
          <Panel
            onClose={close}
            onTopicChange={setTopic}
            open={open}
            receiptId={receiptId}
            topic={topic}
          />
        ) : null
      ) : null}

      <button
        ref={launcherRef}
        inert={hidden}
        type="button"
        data-slot="support-launcher"
        data-quiet={(quiet && !open) || undefined}
        onClick={() => (open ? close() : openWidget())}
        onFocus={() => void loadPanel().catch(() => {})}
        onPointerEnter={() => void loadPanel().catch(() => {})}
        aria-label={open ? "Close help and feedback" : "Help and feedback"}
        aria-expanded={open}
        className={cn(
          "group flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-safe:animate-fade-up",
          inApp
            ? "max-md:data-[quiet]:hidden [:root:has([data-slot=selection-bar])_&]:hidden"
            : "sm:size-12",
        )}
      >
        {open ? (
          <span className="flex size-full items-center justify-center rounded-full bg-secondary text-secondary-foreground shadow-lg shadow-black/40 light:shadow-float ring-1 ring-border transition hover:bg-muted">
            <X aria-hidden className="size-5" />
          </span>
        ) : (
          <span
            className={cn(
              "relative block transition motion-safe:group-hover:-translate-y-0.5",
              inApp ? "size-10" : "size-full",
            )}
          >
            <span className="flex size-full items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-black/40 light:shadow-float ring-2 ring-background">
              <BrandMark small className={inApp ? "size-5" : "size-5 sm:size-6"} />
            </span>
            {/* The chat badge says what the mark opens. */}
            <span
              className={cn(
                "absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background",
                inApp ? "size-4" : "size-5",
              )}
            >
              <MessageCircle
                aria-hidden
                className={inApp ? "size-2.5" : "size-3"}
                strokeWidth={2.75}
              />
            </span>
          </span>
        )}
      </button>
    </div>
  );
}
