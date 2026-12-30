import { readFileSync } from "node:fs";
import { resolveReceiptDate } from "@receipt-ocr/calendar";
import { DEFAULT_PLANS } from "@receipt-ocr/core/plans";
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import {
  collectionMetadata,
  contentMetadata,
  contentPageAt,
  contentPath,
  contentTitle,
  guideJsonLd,
  hubPages,
} from "@/lib/content";
import { guideTexts, parseInline } from "@/lib/content/guide-text";
import { guidePages, guidesCollection } from "@/lib/content/guides";
import { OWNER, siteNodeIds } from "@/lib/seo";
import { PRODUCTION_ORIGIN } from "@/lib/seo-hosts";

const abs = (path: string) => new URL(path, PRODUCTION_ORIGIN).toString();
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const cases = guidePages.map((guide) => [contentPath(guide), guide] as const);

/** Every link in the guide's marked-up text, the sources included. */
const links = (guide: (typeof guidePages)[number]) => [
  ...guideTexts(guide).flatMap((text) =>
    parseInline(text).flatMap((node) => (node.kind === "link" ? [node.href] : [])),
  ),
  ...guide.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === "action" ? [b.href] : []))),
  ...guide.sources.map((source) => source.url),
];

/** Everything a reader sees, code included, for claim checks. */
const allText = (guide: (typeof guidePages)[number]) =>
  [
    guide.title,
    guide.description,
    guide.h1,
    guide.dek,
    ...guideTexts(guide),
    ...guide.sections.flatMap((s) => [
      s.heading,
      ...s.blocks.flatMap((b) => (b.kind === "code" ? [b.code] : [])),
    ]),
  ].join("\n");

describe("guides", () => {
  it("the first guide is at /guides/receipt-ocr, and the hub lists guides newest first", () => {
    expect(guidePages.map(contentPath)).toContain("/guides/receipt-ocr");
    const updated = hubPages("guides").map((page) => page.updated);
    expect(updated).toEqual([...updated].sort().reverse());
    expect(guidesCollection.heroArt).toBeUndefined();
  });

  it.each(cases)("%s: dates are real, ordered and not in the future", (_path, guide) => {
    for (const date of [guide.published, guide.updated, guide.checked]) {
      expect(date).toMatch(isoDate);
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date);
      expect(new Date(`${date}T00:00:00Z`).getTime()).toBeLessThanOrEqual(Date.now());
    }
    expect(guide.updated >= guide.published).toBe(true);
  });

  it.each(cases)("%s: title, headline and social card fit", (_path, guide) => {
    expect(contentTitle(guide).length).toBeLessThanOrEqual(60);
    expect(guide.h1.length).toBeLessThan(110);
    expect(guide.og.accent.length).toBeLessThanOrEqual(24);
  });

  it.each(cases)("%s: section ids are unique kebab-case anchors", (_path, guide) => {
    const ids = [...guide.sections.map((s) => s.id), "sources", "how-we-wrote-this", "related"];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const id of guide.hubSections) expect(ids).toContain(id);
  });

  it.each(cases)(
    "%s: every internal link is a real page, every other link is https",
    (path, guide) => {
      const routes = new Set([...sitemap().map((e) => new URL(e.url).pathname), "/sign-up"]);
      for (const href of links(guide)) {
        if (href.startsWith("/")) expect(routes.has(href), `${path} -> ${href}`).toBe(true);
        else expect(href, path).toMatch(/^https:\/\//);
      }
      for (const target of guide.related) {
        expect(contentPageAt(target), `${path} -> ${target}`).toBeDefined();
        expect(target).not.toBe(path);
      }
      expect(guide.sources.length).toBeGreaterThan(0);
    },
  );

  it.each(cases)("%s: blocks are well formed", (path, guide) => {
    const blocks = guide.sections.flatMap((s) => s.blocks);
    expect(blocks.filter((b) => b.kind === "callout").length, path).toBeLessThanOrEqual(2);
    for (const block of blocks) {
      if (block.kind === "table") {
        for (const row of block.rows) expect(row, block.caption).toHaveLength(block.columns.length);
        expect(new Set(block.rows.map((r) => r[0])).size, block.caption).toBe(block.rows.length);
        if (block.mobile === "grid") expect(block.columns.length).toBeLessThanOrEqual(4);
      }
      if (block.kind === "image") {
        // The PNG's own size, so next/image reserves the right box.
        const png = readFileSync(new URL(`../../../public${block.src}`, import.meta.url));
        expect([png.readUInt32BE(16), png.readUInt32BE(20)], block.src).toEqual([
          block.width,
          block.height,
        ]);
      }
    }
  });

  it.each(cases)("%s: claims stay within what the product does", (path, guide) => {
    const text = allText(guide);
    // CSV is the only export, the on-device reader page is not linked, and the provider is unnamed.
    expect(text, path).not.toMatch(/xlsx|export(s|ed)? (to|as) excel|excel export/i);
    expect(
      links(guide).some((href) => href.startsWith("/receipt-to-csv")),
      path,
    ).toBe(false);
    expect(text, path).not.toMatch(/gemini|claude|\bopus\b|\bsonnet\b|\bgpt-\d/i);
  });
});

describe("the receipt OCR guide's claims about ReceiptOCR", () => {
  const text = allText(guidePages.find((guide) => guide.slug === "receipt-ocr")!);

  it("the 50-receipt test fits the free plan as the guide says", () => {
    const { receiptsPerDay, receiptsPerMonth } = DEFAULT_PLANS.free;
    expect(receiptsPerMonth).toBe(50);
    expect(Math.ceil(50 / receiptsPerDay)).toBe(3);
    expect(text).toContain("It takes three days and uses all of that month's free scans.");
  });

  it("the worked example's date is flagged when read month first, and not when read day first", () => {
    const reasons = (modelReading: string) =>
      resolveReceiptDate({
        dates: [{ text: "04.11.2026", label: null, role: "sale", calendar: null }],
        modelReading,
        currency: "EUR",
        uploadDay: "2026-12-30",
      }).reasons;
    expect(reasons("2026-04-11")).toEqual(["date_ambiguous"]);
    expect(reasons("2026-11-04")).toEqual([]);
    expect(text).toContain("it flags a date that reads two ways unless");
  });
});

describe("guide metadata and JSON-LD", () => {
  it.each(cases)("%s: an article with its dates, author and own title", (path, guide) => {
    const metadata = contentMetadata(guide);
    expect(metadata.title).toEqual(guide.absoluteTitle ? { absolute: guide.title } : guide.title);
    expect(metadata.alternates?.canonical).toBe(path);
    expect(metadata.openGraph).toMatchObject({
      type: "article",
      publishedTime: guide.published,
      modifiedTime: guide.updated,
      authors: [OWNER.url],
      title: contentTitle(guide),
    });
    // The page names its own card; Next would otherwise keep the site default.
    const card = `${path}/opengraph-image/card`;
    expect(metadata.openGraph?.images).toEqual([expect.objectContaining({ url: card })]);
    expect(metadata.twitter?.images).toEqual([expect.objectContaining({ url: card })]);
  });

  it("the hub names its own card", () => {
    expect(collectionMetadata(guidesCollection).openGraph?.images).toEqual([
      expect.objectContaining({ url: "/guides/opengraph-image", alt: guidesCollection.ogImageAlt }),
    ]);
  });

  it.each(cases)("%s: breadcrumb, WebPage and Article, every @id resolved", (path, guide) => {
    const graph = guideJsonLd(guide)["@graph"] as Array<Record<string, unknown>>;
    expect(graph.map((n) => n["@type"])).toEqual([
      "BreadcrumbList",
      "WebPage",
      "Article",
      "WebSite",
      "WebApplication",
      "Person",
      "Organization",
    ]);
    const ids = new Set(graph.map((n) => n["@id"]));
    for (const ref of JSON.stringify(graph).matchAll(/\{"@id":"([^"]+)"\}/g)) {
      expect(ids.has(ref[1]), ref[1]).toBe(true);
    }
    const [crumbs, , article] = graph as [
      { itemListElement: Array<{ item: string; name: string }> },
      unknown,
      Record<string, unknown>,
    ];
    expect(crumbs.itemListElement.map((c) => [c.name, c.item])).toEqual([
      ["Home", abs("/")],
      ["Guides", abs("/guides")],
      [guide.navLabel, abs(path)],
    ]);
    expect(article).toMatchObject({
      headline: guide.h1,
      description: guide.description,
      image: abs(`${path}/opengraph-image/card`),
      datePublished: guide.published,
      dateModified: guide.updated,
      author: { "@id": siteNodeIds().person },
      publisher: { "@id": siteNodeIds().organization },
    });
    expect(JSON.stringify(graph)).not.toMatch(/FAQPage|aggregateRating|"review"/);
  });
});
