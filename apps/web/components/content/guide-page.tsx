import { cn } from "@receipt-ocr/ui/lib/utils";
import { ArrowRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Breadcrumbs, Cta, focusRing, hubCta, Shell } from "@/components/content/content-page";
import {
  Disclosure,
  GuideBlockView,
  Inline,
  OUTBOUND_REL,
  proseLink,
} from "@/components/content/guide-blocks";
import { GuideFigure, ReceiptToRowCard } from "@/components/content/guide-figures";
import { GuideRail } from "@/components/content/guide-rail";
import {
  collectionById,
  collectionJsonLd,
  contentBreadcrumbs,
  contentPageAt,
  contentPath,
  guideJsonLd,
  hubPages,
  isGuide,
  isUseCase,
  pagesIn,
} from "@/lib/content";
import { readingMinutes } from "@/lib/content/guide-text";
import type { ContentCollection, ContentPage, GuidePage } from "@/lib/content/types";
import { formatLegalDate, OWNER } from "@/lib/seo";

const h2Class =
  "scroll-mt-24 text-2xl leading-8 font-semibold tracking-tight md:text-3xl md:leading-9";
const metaClass = "font-mono text-xs text-muted-foreground tabular-nums";

/**
 * "13 min read · Updated December 19, 2026"; a guide's reading time is counted, never typed.
 * `wrapDate` puts the date on its own line on phones, where a line would otherwise end in the dot.
 */
function GuideMeta({ guide, wrapDate }: { guide: GuidePage; wrapDate?: boolean }) {
  return (
    <>
      <span>{readingMinutes(guide)} min read</span>
      <span aria-hidden className={cn(wrapDate && "max-sm:hidden")}>
        ·
      </span>
      <span className={cn(wrapDate && "max-sm:basis-full")}>
        Updated <time dateTime={guide.updated}>{formatLegalDate(guide.updated)}</time>
      </span>
    </>
  );
}

/**
 * The guides hub and Related list: one row per page, the title link covering the row so the row
 * is one tap target and one tab stop.
 */
function PageRows({ pages, heading: Heading }: { pages: ContentPage[]; heading: "h2" | "h3" }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {pages.map((page) => (
        <li
          className="group relative rounded-sm py-6 focus-within:ring-2 focus-within:ring-ring"
          key={contentPath(page)}
        >
          <Heading className="text-lg leading-7 font-semibold text-balance md:text-xl">
            <Link
              className="after:absolute after:inset-0 focus-visible:outline-none group-hover:text-primary group-hover:underline group-hover:underline-offset-4"
              href={contentPath(page)}
            >
              {page.h1}
            </Link>
          </Heading>
          <p className="mt-2 max-w-[680px] leading-[26px] text-muted-foreground">
            {isGuide(page) ? page.dek : page.description}
          </p>
          {isGuide(page) ? (
            <p className={cn("mt-3 flex flex-wrap gap-x-2", metaClass)}>
              <GuideMeta guide={page} />
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

type TocEntry = { id: string; label: string };

/** The phone and tablet contents; `GuideRail` is the desktop one. */
function TocList({ entries }: { entries: TocEntry[] }) {
  return (
    <ol className="flex flex-col">
      {entries.map((entry) => (
        <li key={entry.id}>
          <a
            className={`flex min-h-11 items-center rounded-sm py-1 text-sm leading-5 text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
            href={`#${entry.id}`}
          >
            {entry.label}
          </a>
        </li>
      ))}
    </ol>
  );
}

function ArticleSection({
  id,
  heading,
  children,
}: {
  id: string;
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-12 md:mt-20">
      <h2 className={h2Class} id={id}>
        {heading}
      </h2>
      <div className="mt-3 flex flex-col gap-5 md:mt-4">{children}</div>
    </section>
  );
}

/** The guide's main numbers, beside the lead on desktop and under it on smaller screens. */
function InShort({ points }: { points: GuidePage["summary"] }) {
  return (
    <aside aria-labelledby="in-short" className="border-l-2 border-primary/60 pl-5 lg:self-start">
      <p
        className="font-mono text-xs uppercase tracking-[0.22em] text-muted-foreground"
        id="in-short"
      >
        In short
      </p>
      <ul className="mt-3 grid gap-4 sm:max-lg:grid-cols-3" role="list">
        {points.map((point) => (
          <li key={point.value}>
            <p className="font-mono text-lg leading-6 font-semibold tabular-nums">{point.value}</p>
            <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{point.text}</p>
          </li>
        ))}
      </ul>
    </aside>
  );
}

const ARTICLE_ID = "guide";

/**
 * One guide: header, lead with "In short", contents, lead figure, sections, related pages, sources,
 * method, then the CTA band.
 */
export function GuidePageView({ guide }: { guide: GuidePage }) {
  const collection = collectionById(guide.collection);
  const related = guide.related
    .map(contentPageAt)
    .filter((page): page is ContentPage => page !== undefined);
  const toc: TocEntry[] = [
    ...guide.sections.map((section) => ({ id: section.id, label: section.toc ?? section.heading })),
    { id: "sources", label: "Sources" },
    { id: "how-we-wrote-this", label: "How we wrote this" },
  ];

  return (
    <Shell hideSupportOver={ARTICLE_ID} jsonLd={guideJsonLd(guide)}>
      <article id={ARTICLE_ID} className="px-5 pt-28 md:pt-36">
        <div className="mx-auto max-w-5xl">
          <header>
            <Breadcrumbs trail={contentBreadcrumbs(guide)} />
            <p className="mt-6 font-mono text-xs uppercase tracking-[0.22em] text-primary">Guide</p>
            <h1 className="mt-3 max-w-[880px] text-3xl leading-9 font-semibold tracking-tight text-balance md:text-5xl md:leading-[52px]">
              {guide.h1}
            </h1>
            <p className="mt-5 max-w-[680px] text-lg leading-7 text-pretty text-muted-foreground md:text-xl md:leading-[30px]">
              {guide.dek}
            </p>
            <p className={cn("mt-5 flex flex-wrap gap-x-2 gap-y-1", metaClass)}>
              <span>
                By{" "}
                <a className={proseLink} href="#how-we-wrote-this">
                  {OWNER.name}
                </a>
              </span>
              <span aria-hidden>·</span>
              <GuideMeta guide={guide} wrapDate />
            </p>
          </header>

          <div className="mt-8 border-t border-border pt-8">
            <div className="grid gap-8 lg:grid-cols-[minmax(0,680px)_240px] lg:justify-between lg:gap-x-16">
              <div className="flex max-w-[680px] flex-col gap-5 text-base leading-7 md:text-lg md:leading-[30px]">
                {guide.lead.map((paragraph) => (
                  <p key={paragraph}>
                    <Inline text={paragraph} />
                  </p>
                ))}
              </div>
              <InShort points={guide.summary} />
            </div>
            <details className="group/toc mt-8 rounded-lg border border-border lg:hidden">
              <summary
                className={`flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 text-sm font-medium [&::-webkit-details-marker]:hidden ${focusRing}`}
              >
                <span>
                  On this page{" "}
                  <span className="font-normal text-muted-foreground">({toc.length} sections)</span>
                </span>
                <ChevronDown
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-open/toc:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <nav aria-label="On this page" className="border-t border-border px-4 py-2">
                <TocList entries={toc} />
              </nav>
            </details>
            {guide.leadFigure ? (
              <div className="mt-10 md:mt-12">
                <GuideFigure
                  block={guide.leadFigure}
                  caption={<Inline text={guide.leadFigure.caption} />}
                />
              </div>
            ) : null}
          </div>

          <div className="lg:grid lg:grid-cols-[minmax(0,680px)_240px] lg:justify-between lg:gap-x-16">
            <div className="hidden lg:col-start-2 lg:row-start-1 lg:block lg:pt-14">
              <GuideRail entries={toc} />
            </div>

            <div className="min-w-0 text-base leading-7 text-foreground md:text-lg md:leading-[30px] lg:col-start-1 lg:row-start-1">
              {guide.sections.map((section) => (
                <ArticleSection heading={section.heading} id={section.id} key={section.id}>
                  {section.blocks.map((block, index) => (
                    <GuideBlockView
                      block={block}
                      id={`${section.id}-${index}`}
                      key={`${section.id}-${index}`}
                    />
                  ))}
                </ArticleSection>
              ))}

              {related.length > 0 ? (
                <ArticleSection
                  heading={related.every(isUseCase) ? "Use cases" : "Related"}
                  id="related"
                >
                  <PageRows heading="h3" pages={related} />
                  {pagesIn(collection.id).length > 1 ? (
                    <p className="text-sm">
                      <Link
                        className={`inline-flex min-h-11 items-center gap-1 rounded-sm text-foreground underline underline-offset-4 lg:min-h-0 ${focusRing}`}
                        href={collection.path}
                      >
                        All {collection.label.toLowerCase()}
                      </Link>
                    </p>
                  ) : null}
                </ArticleSection>
              ) : null}

              <ArticleSection heading="Sources" id="sources">
                <Disclosure
                  summary={
                    <>
                      {guide.sources.length} sources{" "}
                      <span className="font-normal text-muted-foreground">
                        (read on {formatLegalDate(guide.checked)})
                      </span>
                    </>
                  }
                >
                  <ol className="flex list-decimal flex-col pl-[1.5em] text-sm leading-6 marker:text-muted-foreground lg:gap-2">
                    {guide.sources.map((source) => (
                      <li className="pl-1 max-lg:py-2.5" key={source.url}>
                        <a
                          className={cn(proseLink, "max-lg:py-[13px]")}
                          href={source.url}
                          rel={OUTBOUND_REL}
                        >
                          {source.publisher}, {source.title}
                        </a>
                      </li>
                    ))}
                  </ol>
                </Disclosure>
              </ArticleSection>

              <ArticleSection heading="How we wrote this" id="how-we-wrote-this">
                <p>
                  Written by{" "}
                  <a className={proseLink} href={OWNER.url} rel={OUTBOUND_REL}>
                    {OWNER.name}
                  </a>
                  .
                </p>
                {guide.howWeWrote.map((paragraph) => (
                  <p key={paragraph}>
                    <Inline text={paragraph} />
                  </p>
                ))}
              </ArticleSection>
            </div>
          </div>
        </div>
      </article>

      <Cta body={guide.cta.body} heading={guide.cta.heading} />
    </Shell>
  );
}

/**
 * A guide on a hub too short to be a list: the title link covers the whole card, picture included, and
 * the section links sit above it.
 */
function FeaturedGuide({ guide }: { guide: GuidePage }) {
  const path = contentPath(guide);
  const sections = guide.sections.filter((section) => guide.hubSections.includes(section.id));
  return (
    <article className="group relative isolate grid overflow-hidden rounded-2xl border border-border bg-card transition-colors focus-within:border-primary/40 hover:border-primary/40 lg:grid-cols-[1fr_26rem]">
      <div className="p-5 sm:p-8">
        <p className={cn("flex flex-wrap gap-x-2", metaClass)}>
          <GuideMeta guide={guide} />
        </p>
        <h2 className="mt-3 text-xl leading-7 font-semibold tracking-tight text-balance md:text-2xl md:leading-8">
          <Link
            className="rounded-sm group-hover:text-primary after:absolute after:inset-0 after:z-10 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
            href={path}
          >
            {guide.h1}
          </Link>
        </h2>
        <p className="mt-3 max-w-[560px] leading-[26px] text-muted-foreground">{guide.dek}</p>
        <ul aria-label="Sections in this guide" className="relative z-20 mt-5 flex flex-wrap gap-2">
          {sections.map((section) => (
            <li key={section.id}>
              <Link
                className={`flex min-h-11 items-center rounded-full border border-border bg-background px-4 text-sm transition-colors hover:border-primary/40 hover:text-primary lg:min-h-9 ${focusRing}`}
                href={`${path}#${section.id}`}
              >
                {section.toc ?? section.heading}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {guide.leadFigure?.figure === "receipt-to-row" ? <ReceiptToRowCard /> : null}
    </article>
  );
}

/** Below this many guides the hub shows cards; a one-row list reads as unfinished. */
const ROWS_FROM = 3;

/** The guides hub: featured cards while there are few guides, then a list of rows, newest first. */
export function GuidesHubView({ collection }: { collection: ContentCollection }) {
  const guides = hubPages(collection.id).filter(isGuide);
  return (
    <Shell jsonLd={collectionJsonLd(collection)}>
      <section className="relative px-5 pt-32 pb-12 md:pt-40">
        <div className="grid-mask pointer-events-none absolute inset-0 opacity-30">
          <div className="receipt-grid absolute -inset-1" />
        </div>
        <div className="relative mx-auto max-w-5xl">
          <Breadcrumbs
            trail={[
              { name: "Home", path: "/" },
              { name: collection.label, path: collection.path },
            ]}
          />
          <h1 className="mt-6 max-w-[880px] text-3xl leading-9 font-semibold tracking-tight text-balance md:text-5xl md:leading-[52px]">
            {collection.h1}
          </h1>
          <p className="mt-5 max-w-[680px] text-lg leading-[30px] text-pretty text-muted-foreground">
            {collection.intro}
          </p>
        </div>
      </section>
      <div className="px-5">
        <div className="mx-auto max-w-5xl">
          {guides.length < ROWS_FROM ? (
            <div className="grid gap-6">
              {guides.map((guide) => (
                <FeaturedGuide guide={guide} key={guide.slug} />
              ))}
            </div>
          ) : (
            <PageRows heading="h2" pages={guides} />
          )}
          <p className="mt-8 text-sm text-muted-foreground">
            Looking for a workflow?{" "}
            <Link
              className={`inline-flex min-h-11 items-center gap-1 ${proseLink}`}
              href="/use-cases"
            >
              See use cases <ArrowRight aria-hidden className="size-4" />
            </Link>
          </p>
        </div>
      </div>
      <Cta body={hubCta.body} heading={hubCta.heading} />
    </Shell>
  );
}
