import type { ReceiptExtraction } from "@receipt-ocr/ai";

/** Every collection id; add one here with its collection in `lib/content/index.ts`. */
export type ContentCollectionId = "use-cases" | "guides";

/** Lucide icons a page may name; `components/content/content-icons.ts` maps them. */
export type ContentIconName =
  | "briefcase"
  | "building"
  | "calculator"
  | "calendar-range"
  | "camera"
  | "crown"
  | "file-spreadsheet"
  | "folder-plus"
  | "receipt"
  | "search-check"
  | "tags"
  | "user"
  | "user-cog"
  | "users";

/** The decorative illustration beside a hero (`components/content/content-art.tsx`). */
export type HeroArtName = "pipeline" | "trip" | "client" | "tax-year" | "team";

/** A group of content pages under one path, such as `/use-cases`. */
export type ContentCollection = {
  id: ContentCollectionId;
  /** Hub page path, no trailing slash; each page lives at `${path}/${slug}`. */
  path: string;
  /** Breadcrumb and footer column name. */
  label: string;
  /** Hub page title without the "· ReceiptOCR" suffix. */
  title: string;
  description: string;
  h1: string;
  intro: string;
  /** Use cases only; the guides hub is a reading index with no art. */
  heroArt?: HeroArtName;
  /** Set when the hub has its own `opengraph-image.tsx`; the card's alt text. */
  ogImageAlt?: string;
  /** YYYY-MM-DD the hub's visible content last changed (same rule as `UseCasePage.updated`). */
  updated: string;
};

/**
 * One block of the page body. `paragraphs` always render first; `layout` picks what follows:
 * numbered step cards, icon tiles, a does / doesn't list, or the receipt-to-CSV field map.
 */
export type ContentSection = {
  heading: string;
  layout?: "prose" | "steps" | "tiles" | "does-doesnt" | "fieldmap";
  paragraphs?: string[];
  bullets?: string[];
  /** For `steps`: each body at most 25 words. */
  steps?: Array<{ icon: ContentIconName; title: string; body: string }>;
  /** For `tiles`: a one-line body, an optional chip and an optional three-node diagram. */
  tiles?: Array<{
    icon: ContentIconName;
    title: string;
    body: string;
    chip?: string;
    diagram?: [string, string, string];
  }>;
  /** For `does-doesnt`: 3 to 5 each. */
  does?: string[];
  doesnt?: string[];
  /** For `fieldmap`: receipt lines on the left, CSV columns on the right. */
  fieldmap?: {
    /** Printed lines, top to bottom; `amount` is right-aligned. */
    lines: Array<{ text: string; amount?: string }>;
    /** CSV columns in export order; `from` is the index of the line it is read from. */
    fields: Array<{ name: string; value: string; from?: number; note?: string }>;
  };
};

/** Sample receipts are legible: merchant, total and currency, which a real reply may leave null, are set. */
type ExampleExtraction = ReceiptExtraction & { merchant: string; total: number; currency: string };

/**
 * A sample receipt, shown the way the receipt page shows it, with the Receipts CSV below it.
 */
export type ContentExample = {
  heading: string;
  caption: string;
  fileName: string;
  extraction: ExampleExtraction;
  /** Other receipts in the Receipts CSV, after the example one. */
  historyRows?: Array<Omit<ExampleExtraction, "items"> & { itemCount: number; fileName: string }>;
  /** Group names on every row of the Receipts CSV. */
  groups?: string[];
};

export type ContentFaq = { q: string; a: string };

export type UseCasePage = {
  collection: "use-cases";
  /** Lowercase kebab-case; the last URL segment. */
  slug: string;
  /** Title without the "· ReceiptOCR" suffix; the full title must fit 60 characters. */
  title: string;
  /** Meta description, 120 to 155 characters. */
  description: string;
  h1: string;
  /** Short name for the footer, cards and related links. */
  navLabel: string;
  /** Icon on the hub and related cards. */
  icon: ContentIconName;
  heroArt: HeroArtName;
  /** The page's own fact tile, shown after the shared ones under the hero. */
  fact: string;
  /** Lead paragraph under the h1. */
  intro: string;
  /**
   * YYYY-MM-DD the page's visible content last changed; the sitemap's lastModified and the
   * WebPage's dateModified. Set per page and bumped only when that page changes, never shared.
   */
  updated: string;
  sections: ContentSection[];
  example?: ContentExample;
  /** How many sections come before the example; default 1. */
  exampleAfter?: number;
  /** 3 to 5; rendered on the page and as FAQPage JSON-LD, so the two always match. */
  faqs: ContentFaq[];
  /** Paths of other content pages to link at the end. */
  related: string[];
  cta: { heading: string; body: string };
};

/**
 * A paragraph, list item or table cell: plain text with three inline marks, `[text](href)`,
 * `**bold**` and `` `code` `` (`lib/content/guide-text.ts`). Marks do not nest.
 */
type InlineText = string;

export type GuideBlock =
  | { kind: "p"; text: InlineText }
  | { kind: "list"; ordered?: boolean; items: InlineText[] }
  | { kind: "h3"; text: string }
  | { kind: "callout"; tone: "note" | "caution"; title?: string; text: InlineText }
  | {
      kind: "table";
      columns: Array<{ header: string; numeric?: boolean }>;
      rows: InlineText[][];
      /** Says what the table shows; also the table's accessible name. */
      caption: string;
      /** YYYY-MM-DD the figures were read at their source; appended to the caption. */
      checked?: string;
      /**
       * On phones, `stack`: each row becomes a block of labelled cells. `lines`: the first two cells
       * share a line and the rest go below, unlabelled. `grid`: stays a table; must fit 350 px.
       */
      mobile: "stack" | "lines" | "grid";
      /** Set for a table that repeats the figure above it: the block is closed behind this line. */
      collapsed?: string;
    }
  /** `collapsed` as on a table. */
  | { kind: "code"; label: string; code: string; collapsed?: string }
  | {
      kind: "pipeline";
      steps: Array<{ name: string; text: string }>;
      /** Drawn above the steps; also the list's accessible name. */
      title: string;
    }
  | {
      /** Checks that all passed, each with a tick and the numbers it compared. */
      kind: "checklist";
      items: Array<{ check: string; numbers: string }>;
      caption: string;
    }
  /** The page's one button inside the text. */
  | { kind: "action"; label: string; href: string }
  | { kind: "image"; src: string; width: number; height: number; alt: string }
  | GuideFigureBlock;

/** Drawn figures (`components/content/guide-figures.tsx`); their numbers live in `guide-figures.ts`. */
export type GuideFigureId =
  | "receipt-to-row"
  | "field-vs-receipt"
  | "bench-results"
  | "sample-size"
  | "failure-map"
  | "cost-bars";

export type GuideFigureBlock = {
  kind: "figure";
  figure: GuideFigureId;
  /** Short headline drawn inside the figure. */
  title: string;
  /** Says what the figure shows; also the figure's accessible name. */
  caption: string;
  /** What a screen reader hears instead of the drawing: every number the figure shows. */
  alt: string;
};

export type GuideSection = {
  /** Set by hand, not derived from the heading, so links to it survive a copy edit. */
  id: string;
  heading: string;
  /** Shorter label for "On this page"; defaults to the heading. */
  toc?: string;
  blocks: GuideBlock[];
};

export type GuidePage = {
  collection: "guides";
  /** Lowercase kebab-case; the last URL segment. */
  slug: string;
  /** With `absoluteTitle`, the whole `<title>`; otherwise the suffix is added. Fits 60 either way. */
  title: string;
  absoluteTitle?: boolean;
  /** Meta description, 120 to 155 characters. */
  description: string;
  h1: string;
  /** Breadcrumb, footer and related rows. */
  navLabel: string;
  /** One or two sentences under the h1. */
  dek: string;
  /** Paragraphs before the first section. */
  lead: InlineText[];
  /** "In short", beside the lead: a figure from the guide and what it means. */
  summary: Array<{ value: string; text: string }>;
  /** Drawn after the lead at the full page width. */
  leadFigure?: GuideFigureBlock;
  /** YYYY-MM-DD; never changes. */
  published: string;
  /** YYYY-MM-DD, bumped only when visible content changes. */
  updated: string;
  /** YYYY-MM-DD the sources were last read. */
  checked: string;
  sections: GuideSection[];
  sources: Array<{ publisher: string; title: string; url: string }>;
  /** Paragraphs under "How we wrote this", after the byline. */
  howWeWrote: InlineText[];
  /** Section ids the hub's featured card links to. */
  hubSections: string[];
  /** Paths of other content pages. */
  related: string[];
  cta: { heading: string; body: string };
  /** The social card; `accent` is the second line and fits 24 characters. */
  og: { headline: string; accent: string; caption: string };
};

export type ContentPage = UseCasePage | GuidePage;
