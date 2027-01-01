"use client";

import { ArrowRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Brand } from "@/components/brand";
import { useSiteInstall } from "@/components/landing-install";
import { StandaloneBack } from "@/components/standalone";
import type { NavLink } from "@/components/site-header";
import { useHoldBottom } from "@/lib/bottom-slot";
import { hasSignedInHint } from "@/lib/signed-in-hint";

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

const noopSubscribe = () => () => {};

const join = (...classes: string[]) => classes.join(" ");

/** `page` on the link's own page, `true` inside its section (a guide under Guides). */
function currentFor(href: string, pathname: string): "page" | "true" | undefined {
  if (!href.startsWith("/") || href.includes("#")) return undefined;
  if (pathname === href) return "page";
  return pathname.startsWith(`${href}/`) ? "true" : undefined;
}

/**
 * The interactive part of SiteHeader. Button classes arrive precomputed from the server so this
 * island doesn't ship cva and tailwind-merge; plain template strings join the rest.
 */
export function SiteHeaderBar({
  links,
  primaryClass,
  ghostClass,
}: {
  links: NavLink[];
  primaryClass: string;
  ghostClass: string;
}) {
  // Server and first client render show the signed-out buttons; a cookie hint then swaps the CTA.
  const session = useSyncExternalStore(noopSubscribe, hasSignedInHint, () => false);
  const [docked, setDocked] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const install = useSiteInstall();
  const pathname = usePathname();
  useHoldBottom("site-menu", menuOpen);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenuOpen(false);
    if (restoreFocus) toggleRef.current?.focus();
  }, []);

  useEffect(() => {
    // Two thresholds, so a finger resting near the edge doesn't flip the header back and forth.
    const onScroll = () => setDocked((was) => window.scrollY > (was ? 4 : 16));
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    // Two frames on, so a page that loads already scrolled is painted docked before anything animates.
    // Not state: a render here re-reads the sign-in hint and can swap a button as it's being pressed.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => headerRef.current?.setAttribute("data-animate", ""));
    });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu(true);
    };
    // CSS hides the menu from `lg`; close it too, so it isn't still counted as open.
    const wide = window.matchMedia("(width >= 64rem)");
    const onWide = () => {
      if (wide.matches) closeMenu(false);
    };
    window.addEventListener("keydown", onKeyDown);
    wide.addEventListener("change", onWide);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      wide.removeEventListener("change", onWide);
    };
  }, [menuOpen, closeMenu]);

  return (
    <header
      ref={headerRef}
      // A short window scrolls the header away, but not from under an open menu: that would leave
      // only the blurred page.
      className={join(
        "fixed inset-x-0 top-0 z-50",
        menuOpen ? "" : "[@media(height<28rem)]:absolute",
      )}
      data-docked={docked || menuOpen || undefined}
      data-slot="site-header"
      onBlur={(event) => {
        // Null when the window itself loses focus, which shouldn't close the menu.
        const next = event.relatedTarget;
        if (menuOpen && next && !event.currentTarget.contains(next)) closeMenu(false);
      }}
    >
      {/* Outside the dock, whose transform would become the containing block of a fixed child. */}
      {menuOpen && (
        <div
          aria-hidden
          className="fixed inset-0 -z-10 touch-pinch-zoom bg-background/70 backdrop-blur-sm lg:hidden"
          onClick={() => closeMenu(false)}
          // `touch-action` stops a drag from scrolling the page behind, but not a wheel. A trackpad
          // pinch arrives as a wheel with ctrlKey.
          onWheel={(event) => {
            if (!event.ctrlKey) closeMenu(false);
          }}
        />
      )}
      <div className="site-header-dock relative">
        <span aria-hidden className="site-header-edge" />
        <span aria-hidden className="site-header-fill" />
        <div
          className="relative mx-auto grid h-14 w-[calc(100%-2*var(--side))] max-w-6xl grid-cols-[1fr_auto] items-center gap-2 sm:gap-3 lg:grid-cols-[1fr_auto_1fr] standalone:grid-cols-[1fr_auto]!"
          data-slot="site-header-row"
        >
          <Link
            aria-label="ReceiptOCR home"
            className={join(
              "inline-flex min-h-11 items-center justify-self-start rounded-lg standalone:hidden",
              focusRing,
            )}
            href="/"
          >
            {/* Below 375px only the mark fits beside Sign in, Start free and the menu. */}
            <Brand glow={false} wordmarkClassName="max-[374px]:hidden" />
          </Link>
          <div className="hidden min-h-11 items-center standalone:flex">
            <Brand glow={false} />
          </div>

          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex standalone:hidden!">
            {links.map((link) => (
              <a
                aria-current={currentFor(link.href, pathname)}
                className={join(
                  "relative flex min-h-10 items-center rounded-full px-4 text-sm text-muted-foreground transition-colors pointer-coarse:min-h-11 hover:bg-wash hover:text-foreground aria-[current]:text-foreground aria-[current]:after:absolute aria-[current]:after:inset-x-4 aria-[current]:after:bottom-[5px] aria-[current]:after:h-0.5 aria-[current]:after:rounded-full aria-[current]:after:bg-primary forced-colors:aria-[current]:after:bg-[Highlight]",
                  focusRing,
                )}
                href={link.href}
                key={link.href}
              >
                {link.label}
              </a>
            ))}
          </nav>

          <StandaloneBack
            className={join(
              "hidden min-h-11 items-center gap-1.5 rounded-full px-4 text-sm text-muted-foreground transition-colors hover:text-foreground standalone:inline-flex",
              focusRing,
            )}
          />
          {/* The installed app has its own way in; it offers Back instead (above). */}
          <div className="flex items-center gap-1 justify-self-end sm:gap-1.5 standalone:hidden">
            {session ? (
              <Link className={primaryClass} href="/app">
                Open the app <ArrowRight aria-hidden className="size-4" />
              </Link>
            ) : (
              <>
                <Link className={ghostClass} href="/sign-in">
                  Sign in
                </Link>
                <Link className={primaryClass} href="/sign-up">
                  Start free
                </Link>
              </>
            )}
            <button
              ref={toggleRef}
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? "site-menu" : undefined}
              onClick={() => (menuOpen ? closeMenu(true) : setMenuOpen(true))}
              className={join(
                "-mr-3 flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground lg:hidden",
                focusRing,
              )}
            >
              {menuOpen ? (
                <X aria-hidden className="size-5" />
              ) : (
                <Menu aria-hidden className="size-5" />
              )}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            aria-label="Main"
            className="max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain rounded-b-3xl border-b border-border bg-card px-[calc(var(--side)-1rem)] pt-2 pb-3 shadow-lg shadow-black/40 light:shadow-float lg:hidden"
            id="site-menu"
          >
            <ul className="flex flex-col">
              {links.map((link) => (
                <li key={link.href}>
                  <a
                    aria-current={currentFor(link.href, pathname)}
                    className={join(
                      "relative flex min-h-12 items-center rounded-2xl px-4 text-base text-muted-foreground transition-colors hover:bg-wash hover:text-foreground aria-[current]:bg-wash aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:before:absolute aria-[current]:before:inset-y-3.5 aria-[current]:before:left-1.5 aria-[current]:before:w-[3px] aria-[current]:before:rounded-full aria-[current]:before:bg-primary forced-colors:aria-[current]:before:bg-[Highlight]",
                      focusRing,
                    )}
                    href={link.href}
                    onClick={() => closeMenu(false)}
                  >
                    {link.label}
                  </a>
                </li>
              ))}
              {install.available && (
                <li className="mt-1 border-t border-border pt-1">
                  <button
                    className={join(
                      "flex min-h-12 w-full items-center rounded-2xl px-4 text-left text-base text-muted-foreground transition-colors hover:bg-wash hover:text-foreground",
                      focusRing,
                    )}
                    onClick={() => {
                      closeMenu(false);
                      void install.start();
                    }}
                    type="button"
                  >
                    Get the app
                  </button>
                </li>
              )}
            </ul>
          </nav>
        )}
      </div>
      {install.guide}
    </header>
  );
}
