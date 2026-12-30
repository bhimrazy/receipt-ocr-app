import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Download, KeyRound, PencilLine, ScanLine } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { CookieSettingsButton } from "@/components/consent/cookie-settings-button";
import { supportEmail } from "@/lib/env";
import { getPlanTable } from "@/lib/plan-limits";
import { ThemeToggle } from "@/components/theme-toggle";
import { AuthMessage } from "./auth-field";
import { allowance } from "@/lib/plan-copy";

const valueProps = (freeAllowance: string | null) => [
  {
    icon: ScanLine,
    title: "Scans the whole receipt",
    desc: "Merchant, date, line items, tax and total, as rows you can export.",
  },
  {
    icon: PencilLine,
    title: "You check it",
    desc: "Fix a misread merchant, date, tax or total before it goes into your books.",
  },
  {
    icon: Download,
    title: "Export a CSV",
    desc: freeAllowance
      ? `Free plan: ${freeAllowance}, no card required.`
      : "Download your receipts as a CSV.",
  },
];

const footerLink =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Links to the landing page, except in the installed app, which has no landing page. */
function HomeLogo({ className }: { className: string }) {
  return (
    <div className={className}>
      <Link
        aria-label="ReceiptOCR home"
        className="inline-flex min-h-11 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring standalone:hidden"
        href="/"
      >
        <Brand />
      </Link>
      <div className="hidden min-h-11 items-center standalone:flex">
        <Brand />
      </div>
    </div>
  );
}

/**
 * Shows the free plan's saved limits unless `planInCard` (the page's own card states them); pages using it
 * revalidate hourly or on save.
 */
export async function AuthLayout({
  children,
  subtitle,
  planInCard = false,
}: {
  children: React.ReactNode;
  subtitle: string;
  planInCard?: boolean;
}) {
  const plans = await getPlanTable();
  return (
    // From lg the consent card lies over the left panel, clear of every link, so the page doesn't
    // grow for it (globals.css) and gain a scrollbar.
    <div className="relative grid min-h-dvh overflow-x-clip bg-background lg:mb-[calc(var(--site-bottom-inset,0px)*-1)] lg:grid-cols-2">
      <aside className="relative hidden flex-col justify-between gap-8 border-r border-border bg-secondary/20 p-10 lg:flex xl:p-12">
        <div
          aria-hidden
          className="grid-mask pointer-events-none absolute inset-0 overflow-hidden opacity-30"
        >
          <div className="receipt-grid absolute -inset-1" />
        </div>
        <div
          aria-hidden
          className="hero-aurora pointer-events-none absolute left-1/3 top-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-60"
        />
        <HomeLogo className="relative z-10 w-fit" />
        <div className="relative z-10 max-w-md">
          {/* The form card holds the page's h1, so this stays a paragraph. */}
          <p className="text-balance text-4xl font-bold leading-tight tracking-tight">
            Turn receipt photos into <span className="text-gradient">spreadsheet rows</span>
          </p>
          <p className="mt-4 text-pretty leading-7 text-muted-foreground">{subtitle}</p>
          <ul className="mt-8 flex flex-col gap-5">
            {valueProps(planInCard ? null : allowance(plans.free)).map(
              ({ icon: Icon, title, desc }) => (
                <li className="flex items-start gap-4" key={title}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <div>
                    <p className="font-medium">{title}</p>
                    <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{desc}</p>
                  </div>
                </li>
              ),
            )}
          </ul>
        </div>
        <p className="relative z-10 text-xs text-muted-foreground">
          © {new Date().getFullYear()} ReceiptOCR
        </p>
      </aside>

      <div className="relative flex min-w-0 flex-col">
        <div
          aria-hidden
          className="absolute left-1/2 top-[35%] size-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-[170px] lg:hidden"
        />
        {/* Top-anchored, not centred: a centred card moves up by half of whatever it grows by (an
            error, a challenge). The offset puts the sign-in card near the middle and leaves room
            for an error before the page scrolls; phones add the logo above it. */}
        <main className="relative z-10 flex flex-1 flex-col items-center pb-4 pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] pt-[max(1rem+env(safe-area-inset-top),calc(50dvh-24rem))] short:pt-[calc(0.5rem+env(safe-area-inset-top))] sm:px-5 lg:pt-[max(1rem,calc(50dvh-21rem))]">
          <div className="flex w-full max-w-md flex-col items-center">
            <HomeLogo className="mb-6 short:mb-3 lg:hidden" />
            {children}
          </div>
        </main>
        <footer className="relative z-10 flex flex-wrap items-center justify-center gap-x-6 px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <nav
            aria-label="Legal"
            className="flex gap-6 text-sm text-muted-foreground standalone:hidden"
          >
            <Link className={footerLink} href="/">
              Home
            </Link>
            <Link className={footerLink} href="/privacy">
              Privacy
            </Link>
            <Link className={footerLink} href="/terms">
              Terms
            </Link>
            <CookieSettingsButton
              className={cn(footerLink, "h-auto px-0 font-normal hover:bg-transparent")}
            />
          </nav>
          <ThemeToggle className="standalone:hidden" />
          {/* The installed app is not the website: no Home, and the theme and cookie choices are
              in Settings after sign-in. */}
          <nav
            aria-label="Legal"
            className="hidden items-center gap-1 text-xs text-muted-foreground standalone:flex"
          >
            <Link className={cn(footerLink, "px-2")} href="/privacy">
              Privacy
            </Link>
            <span aria-hidden>·</span>
            <Link className={cn(footerLink, "px-2")} href="/terms">
              Terms
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

/** Generic on purpose: what is missing is logged at boot (`auth.not_configured`), not shown. */
export function AuthNotConfiguredCard() {
  return (
    <AuthMessage
      actions={
        <>
          {supportEmail ? (
            <a
              className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full")}
              href={`mailto:${supportEmail}`}
            >
              Contact support
            </a>
          ) : null}
          <Link className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full")} href="/">
            Go to the home page
          </Link>
        </>
      }
      icon={KeyRound}
      title="Sign-in isn't set up yet"
      tone="warning"
    >
      <p>Please contact the administrator.</p>
    </AuthMessage>
  );
}
