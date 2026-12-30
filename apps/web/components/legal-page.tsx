import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { SiteFooter } from "@/components/site-footer";
import { StandaloneBack } from "@/components/standalone";
import { SupportWidget } from "@/components/support-widget";

export type LegalSection = {
  heading: string;
  /** A paragraph, or one that opens with the name of what it is about. */
  body: (string | { label: string; text: string })[];
  /** Rendered as one line of links after the body. */
  links?: Array<{ label: string; href: string }>;
};

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Slim header shared by legal and error pages, sized to their max-w-3xl column. In the installed
 * app the logo is not a link and "Back to home" becomes Back, to `backFallback` when there is no
 * previous screen.
 */
export function SlimHeader({ backFallback }: { backFallback?: string } = {}) {
  const backClass = `min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground ${focusRing}`;
  return (
    <header className="border-b border-border px-5">
      <div className="mx-auto flex h-16 max-w-3xl items-center justify-between">
        <Link
          aria-label="ReceiptOCR home"
          className={`inline-flex min-h-11 items-center rounded-lg standalone:hidden ${focusRing}`}
          href="/"
        >
          <Brand />
        </Link>
        <div className="hidden min-h-11 items-center standalone:flex">
          <Brand />
        </div>
        <Link className={`inline-flex standalone:hidden ${backClass}`} href="/">
          <ArrowLeft aria-hidden className="size-4" /> Back to home
        </Link>
        <StandaloneBack
          className={`hidden standalone:inline-flex ${backClass}`}
          fallback={backFallback}
        />
      </div>
    </header>
  );
}

export function LegalPage({
  title,
  updated,
  intro,
  sections,
  children,
}: {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
  /** Extra content after the sections, e.g. the cookie list. */
  children?: React.ReactNode;
}) {
  return (
    <>
      <SlimHeader />
      <main className="bg-background text-foreground">
        <article className="mx-auto max-w-3xl px-5 py-14 md:py-16">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-primary">Legal</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">{title}</h1>
          <p className="mt-3 font-mono text-xs text-muted-foreground">Last updated {updated}</p>
          <p className="mt-6 text-pretty leading-7 text-foreground/85">{intro}</p>

          {process.env.NODE_ENV !== "production" && (
            <p className="mt-8 rounded-xl bg-warning/10 p-4 text-sm leading-6 text-warning ring-1 ring-inset ring-warning/30">
              Development only: this copy has not had legal review yet. This note is hidden in
              production.
            </p>
          )}

          <div className="mt-10 flex flex-col gap-9">
            {sections.map((section) => (
              <section key={section.heading}>
                <h2 className="text-lg font-semibold tracking-tight">{section.heading}</h2>
                {section.body.map((paragraph) => {
                  const { label, text } =
                    typeof paragraph === "string" ? { label: null, text: paragraph } : paragraph;
                  return (
                    <p className="mt-3 leading-7 text-muted-foreground" key={text}>
                      {label && (
                        <>
                          <span className="font-medium text-foreground">{label}.</span>{" "}
                        </>
                      )}
                      {text}
                    </p>
                  );
                })}
                {section.links && (
                  <p className="mt-3 flex flex-wrap gap-x-4 leading-7">
                    {section.links.map((link) => (
                      <Link
                        className={`inline-flex min-h-11 items-center rounded-sm text-foreground underline underline-offset-4 md:min-h-0 ${focusRing}`}
                        href={link.href}
                        key={link.href}
                      >
                        {link.label}
                      </Link>
                    ))}
                  </p>
                )}
              </section>
            ))}
          </div>
          {children}
        </article>
      </main>
      <SiteFooter narrow />
      <SupportWidget />
    </>
  );
}
