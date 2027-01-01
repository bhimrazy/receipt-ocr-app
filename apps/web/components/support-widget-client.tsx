"use client";

import { cn } from "@receipt-ocr/ui/lib/utils";
import { MessageCircle, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { BrandMark } from "@/components/brand";
import { useSupportNudge } from "@/components/use-support-nudge";
import { useBottomHeld, useHoldBottom } from "@/lib/bottom-slot";
import { NUDGE_ACTION, recordClosed } from "@/lib/support-nudge";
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

/** App pages where, on a phone, the launcher would sit on the task (Scan) or on an amount in the list (Home). */
const QUIET_IN_APP = new Set(["/app", "/app/upload"]);

/**
 * The receipts list and a receipt's page, whose right-aligned amounts the launcher would cover. Help and feedback
 * in the account menu, and Report a problem on a receipt, still open the panel there. Groups lists no amounts.
 */
export const coversAmounts = (pathname: string) =>
  /^\/app\/receipts(\/(?!groups$)[^/]+)?$/.test(pathname);

/**
 * Opens only when the visitor asks (the launcher, the menus' Help and feedback, Report a problem);
 * it never opens itself. `inApp` makes the launcher smaller and hides it below `md` on Home and
 * the Scan page, and at every width on the receipts list and receipt pages (`coversAmounts`). With
 * `hideOver`, the closed launcher hides below `lg` while the element with that id is on screen. Off
 * the app, a few public pages get a rare nudge line beside it.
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
  const away = inApp && coversAmounts(pathname);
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
    recordClosed();
    if (detail.topic) setTopic(detail.topic);
    setReceiptId(detail.receiptId);
    returnFocusRef.current =
      detail.returnFocus ?? (document.activeElement as HTMLElement | null) ?? launcherRef.current;
    setOpened(true);
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    // The opener may have gone with its page, and the launcher is hidden where it would cover amounts.
    const opener = returnFocusRef.current;
    const launcher = away ? document.getElementById("main-content") : launcherRef.current;
    (opener?.isConnected && opener !== launcherRef.current ? opener : launcher)?.focus();
  }, [away]);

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

  const menuOpen = useBottomHeld("site-menu");
  const installUp = useBottomHeld("install-sheet");
  const nudgeBusy = open || hidden || menuOpen || installUp;
  const busyRef = useRef(true);
  useEffect(() => {
    busyRef.current = nudgeBusy;
  }, [nudgeBusy]);
  const busy = useCallback(() => busyRef.current, []);
  const { nudge, leaving, noteRef, hide: hideNudge } = useSupportNudge(pathname, !inApp, busy);
  useEffect(() => {
    if (nudgeBusy) hideNudge();
  }, [nudgeBusy, hideNudge]);

  const dismissNudge = useCallback(() => {
    // Focus was on the note's X; put it somewhere that still exists.
    if (noteRef.current?.contains(document.activeElement)) launcherRef.current?.focus();
    recordClosed();
    hideNudge();
  }, [noteRef, hideNudge]);

  useEffect(() => {
    if (!nudge || leaving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (noteRef.current?.contains(document.activeElement)) dismissNudge();
      else hideNudge();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nudge, leaving, noteRef, dismissNudge, hideNudge]);

  useEffect(() => {
    const onOpen = (event: Event) => openWidget((event as CustomEvent<SupportOpenDetail>).detail);
    window.addEventListener(SUPPORT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(SUPPORT_OPEN_EVENT, onOpen);
  }, [openWidget]);

  return (
    <div
      data-over-hero={hidden || undefined}
      // Read by the app layout too: without the launcher, a page needs less room at its end.
      data-launcher-away={away || undefined}
      className={cn(
        "fixed right-[max(0.5rem,env(safe-area-inset-right))] bottom-[calc(var(--site-bottom-inset,0px)+max(0.5rem+var(--app-bottom-inset,0px),env(safe-area-inset-bottom)))] z-40 flex flex-col items-end gap-3 transition motion-reduce:transition-none sm:right-5 sm:bottom-[calc(var(--site-bottom-inset,0px)+1.25rem)] md:bottom-5 max-lg:data-[over-hero]:pointer-events-none max-lg:data-[over-hero]:translate-y-2 max-lg:data-[over-hero]:opacity-0",
        // The note widens this column; the page beside the launcher stays tappable.
        nudge && !open && "pointer-events-none *:pointer-events-auto",
        // Above the site header, which would cover the title and Close on a short window. In the app,
        // toasts and the impersonation banner stay on top.
        open && !inApp && !menuOpen && "z-[55]",
      )}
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

      {inApp ? null : (
        // Announces only the line, once; the note's buttons stay out of it.
        <p aria-live="polite" className="sr-only">
          {nudge && !leaving ? `${nudge.question} ${NUDGE_ACTION}` : ""}
        </p>
      )}
      {/* The panel takes the note's place at once, so the fade doesn't push it up. */}
      {nudge && !open ? (
        <div
          ref={noteRef}
          inert={leaving}
          data-slot="support-nudge"
          className={cn(
            "relative flex w-max max-w-[min(18rem,calc(100vw-2rem))] items-start rounded-xl bg-card text-card-foreground shadow-2xl shadow-black/50 light:shadow-float ring-1 ring-hairline",
            leaving
              ? "motion-safe:animate-out motion-safe:fade-out-0 motion-safe:fill-mode-forwards motion-safe:duration-150"
              : "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200",
          )}
        >
          {/* Points at the launcher's centre; before the X, so it never covers the X's target or ring. */}
          <span
            aria-hidden
            className="absolute right-4 -bottom-1.5 size-3 rotate-45 bg-card shadow-[1px_1px_0_0_var(--hairline)] sm:right-[1.125rem]"
          />
          <button
            type="button"
            onClick={() => openWidget({ topic: nudge.topic, returnFocus: launcherRef.current })}
            className="group/line min-h-11 min-w-0 rounded-xl py-2.5 pl-3.5 text-left text-sm leading-snug text-pretty focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            {nudge.question}{" "}
            <span className="whitespace-nowrap text-primary underline-offset-2 group-hover/line:underline">
              {NUDGE_ACTION}
            </span>
          </button>
          <button
            type="button"
            onClick={dismissNudge}
            aria-label="Dismiss"
            // A 44 px target around a 32 px square.
            className="group/x relative flex size-11 shrink-0 items-center justify-center outline-none"
          >
            <span className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors group-hover/x:bg-muted group-hover/x:text-foreground group-focus-visible/x:outline-2 group-focus-visible/x:outline-foreground">
              <X aria-hidden className="size-4" />
            </span>
          </button>
        </div>
      ) : null}

      <button
        ref={launcherRef}
        inert={hidden}
        type="button"
        data-slot="support-launcher"
        data-quiet={(quiet && !open) || undefined}
        data-away={away || undefined}
        onClick={() => (open ? close() : openWidget())}
        onFocus={() => void loadPanel().catch(() => {})}
        onPointerEnter={() => void loadPanel().catch(() => {})}
        aria-label={open ? "Close help and feedback" : "Help and feedback"}
        aria-expanded={open}
        className={cn(
          "group flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-safe:animate-fade-up",
          inApp ? "max-md:data-[quiet]:hidden data-[away]:hidden" : "sm:size-12",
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
