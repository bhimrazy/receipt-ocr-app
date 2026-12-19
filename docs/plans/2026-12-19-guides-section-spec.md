# Spec: the `/guides` section and one public header

2026-12-19. Design spec for the build of a `/guides` content section, its first article ("Receipt OCR, explained") and
the one public header that the [2026-12-19 design review](../reviews/2026-12-19-design.md) asked for (finding 3,
decisions 2 and 3). It turns that review's "Blog and guides section" guidance into states, sizes, copy and a content
model, and changes three points of it (marked **Changed** below). The article text is in a gitignored draft; this
spec only fixes its structure.

Reviewed with the gstack `plan-design-review` skill, run non-interactively: no questions were asked, the recommended
option was taken at every step, and every choice the owner still has is in section 13. No mockups were generated (the
skill's board needs a person to pick variants); the wireframes below are the visual reference.

## 1. Scope and line budget

Two PRs, so each stays reviewable and the header lands on its own:

| PR                   | What                                                                                                               | Size (estimate)                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| A. One public header | `PUBLIC_NAV` in `site-header.tsx`, current-item marking, phone menu, legal and 404 pages on the same header, tests | about 150 lines                                          |
| B. Guides            | collection, types, blocks, article and hub views, routes, OG images, JSON-LD, first guide's content, tests         | about 780 lines, of which about 320 are the guide's text |

PR A goes after #359 (it edits `landing-page.tsx` too). PR B can be built in parallel and rebases on A. If the owner
wants a single PR, it is about 930 lines (decision 3).

Out of scope here: scroll-spy in the table of contents, Copy buttons on code blocks, heading anchor links, a second
guide, guide text in `llms-full.txt`, tags or categories, comments, newsletter boxes, a reading progress bar. See
section 12.

## 2. What already exists, and what is new

| Need                                                            | Reuse                                                                                                                                    | New                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Collection, paths, breadcrumb, sitemap, llms.txt, footer column | `lib/content/index.ts` (`contentCollections`, `contentPath`, `contentSitemapEntries`, `contentLlmsSections`, `contentFooterColumns`)     | `lib/content/guides.ts` with `guidesCollection` and `guidePages`          |
| Page shell, breadcrumbs, closing CTA band                       | `Shell`, `Breadcrumbs`, `Cta` in `components/content/content-page.tsx` (export them)                                                     | nothing                                                                   |
| Metadata, canonical                                             | `pageMetadata` in `lib/seo.ts`                                                                                                           | an optional `article` argument for `og:type=article` and its dates        |
| OG image                                                        | `renderOgImage` in `lib/og-image.tsx`, the `app/privacy/opengraph-image.tsx` pattern                                                     | `app/guides/opengraph-image.tsx`, `app/guides/[slug]/opengraph-image.tsx` |
| Code and CSV block                                              | the `<pre>` inside a `Card` in `content-example.tsx` (file-name bar, `tabIndex={0}`, `aria-label`, scrolls inside)                       | extract it as `CodeBlock`; `content-example.tsx` uses it too              |
| Tables                                                          | `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` from `packages/ui`                                             | `DataTable` wrapper with numeric columns and a stacked phone layout       |
| FAQ                                                             | the native `details` list in `ContentPageView`                                                                                           | extract it as `FaqList`                                                   |
| Date text                                                       | `formatLegalDate` in `lib/seo.ts`                                                                                                        | nothing                                                                   |
| Tokens                                                          | `--foreground`, `--muted-foreground`, `--primary`, `--card`, `--hairline`, `--wash`, `--warning`, `--ring`, `--font-mono`, `--font-sans` | none                                                                      |
| Pipeline figure                                                 | the node vocabulary of `content-art.tsx` (hairline strokes, rounded nodes, one primary path)                                             | `PipelineSteps`, an HTML ordered list (section 7.6)                       |

Not reused on guides: `Hero` (it has art and two CTA buttons, which a reading page does not want), `PageCards` (cards
need an icon; guides list as rows), `ContentExampleView` (the guide's worked example is a sequence of text, JSON, a
check table and CSV, not the receipt-page look).

## 3. One public header (PR A)

Every public page shows the same four items, in this order, with the current one marked:

```
[R] ReceiptOCR      Use cases   Guides   Pricing   FAQ             Sign in  [Start free]
                                ======
                                (current: foreground text, 2 px primary bar under the label)
```

- One constant, `PUBLIC_NAV`, in `components/site-header.tsx`: Use cases `/use-cases`, Guides `/guides`, Pricing
  `/pricing`, FAQ `/#faq`. The `links` prop is removed, so no page can drift. Callers today: `landing-page.tsx`,
  `pricing/page.tsx`, `receipt-to-csv/page.tsx`, `content-page.tsx`.
- How it works and Features leave the home header (decision 1). Both stay as home sections and in the footer's
  Product column.
- Page links are `next/link`; FAQ is a link to `/#faq`.
- Current item: `SiteHeaderBar` already runs on the client, so it reads `usePathname()`. An item is current when the
  path equals its `href` (`aria-current="page"`) or starts with `href + "/"` (`aria-current="true"`, for an article
  inside Guides). FAQ is never current.
- Desktop style for the current item: `text-foreground` instead of `text-muted-foreground`, and an `after:` bar
  2 px high, `bg-primary`, `rounded-full`, inset 16 px left and right, 6 px above the pill's bottom edge. Hover stays
  `hover:bg-wash`. The mark is not colour alone: the bar is a shape.
- Phone menu (below `lg`): the same four items as 48 px rows (`min-h-12`, existing). The current row gets `bg-wash`,
  `text-foreground` and `font-medium`, with the same `aria-current`. "Get the app" stays at the end when offered.
- Legal pages (`privacy`, `terms`, `cookies`, `refunds`) and `not-found.tsx` move from the slim `LegalHeader` in
  `components/legal-page.tsx` to `SiteHeader`. The header is fixed, so their first block gets `pt-28 md:pt-32`. The
  installed app keeps its Back behaviour, which `SiteHeaderBar` already has through `StandaloneBack`.

Phone menu at 390, open, on a guide:

```
+--------------------------------------+
| [R] ReceiptOCR   Sign in [Start] [X] |
+--------------------------------------+
| +----------------------------------+ |
| | Use cases                        | |  48 px rows
| |##Guides##########################| |  current: wash fill, medium weight
| | Pricing                          | |
| | FAQ                              | |
| |----------------------------------| |
| | Get the app                      | |  only when install is offered
| +----------------------------------+ |
+--------------------------------------+
```

Tests in PR A: `tests/components/site-header.test.ts` for the current-item rule (exact, child path, FAQ never);
update the header assertions in `e2e/landing.spec.ts`; one e2e check at 390 that the menu lists the four items and
marks Guides on `/guides/receipt-ocr`.

## 4. The `/guides` hub

A reading index, so no art and no buttons in the top band (**Changed** from the use-case hub, which uses `Hero`). The
grid texture stays in this band only, never behind article text.

1440, dark (light is the same layout with light tokens):

```
+--------------------------------------------------------------------------------------------+
| header (section 3), Guides current                                                         |
|                                                                                            |
|      . . . . . . . . receipt-grid texture, grid-mask, opacity 30 . . . . . . . . . . .     |
|      Home > Guides                                     mono 12, muted                      |
|                                                                                            |
|      GUIDES                                            mono 12, tracking 0.22em, primary   |
|      Guides to receipt OCR and receipt data            h1 44/48 semibold, max 880 px       |
|      How receipt readers work, how to check what       18/30 muted, max 680 px              |
|      they return, and how to get receipts into a                                           |
|      spreadsheet. Each guide links its sources.                                            |
|      ------------------------------------------------- hairline, max-w-5xl                  |
|      Receipt OCR, explained: how it works, where       20/28 semibold, link (whole row)     |
|      it fails, and what it costs                                                           |
|      What a receipt reader does with your photo,       16/26 muted, max 680 px              |
|      how often it is right, and how to tell ...                                            |
|      13 min read  ·  Updated December 19, 2026         mono 13, muted                      |
|      ------------------------------------------------- hairline                            |
|                                                                                            |
|      Looking for a workflow? See use cases ->          15, link                            |
|                                                                                            |
|   +----------------------------------------------------------------------------------+     |
|   |                     Try it on your own receipts   (existing Cta band)            |     |
|   +----------------------------------------------------------------------------------+     |
| footer                                                                                     |
+--------------------------------------------------------------------------------------------+
```

390: same order, 20 px side padding, h1 32/38, entries full width, the meta line wraps under the dek.

- Top band padding: `pt-32 md:pt-40`, `pb-12`, as the use-case hero.
- Entry: an `<li>` in a `<ul>` with `divide-y divide-border`, 24 px vertical padding. The title is the only link and
  stretches over the row (`after:absolute after:inset-0`), as `PageCards` does, so the row is one tap target and one
  tab stop. Hover: title `text-primary` and underline. Focus: `ring-2 ring-ring` on the row via `focus-within`.
- The list is ordered by `updated`, newest first.
- Heading level: entries are `h2`, since the hub has no other sections.
- Copy:
  - title `Receipt OCR Guides` (31 characters with the suffix)
  - description `Plain guides to receipt OCR: how receipt readers work, how accurate they are, where they fail, and how to check the data before it reaches your books.` (150)
  - eyebrow `Guides`, h1 `Guides to receipt OCR and receipt data`, intro as in the wireframe
  - cross-link `Looking for a workflow? See use cases` to `/use-cases`
- With one guide the hub shows one row and nothing else. No "more coming" line (claims rule in
  `docs/product-standards.md`).

## 5. The article page

### 5.1 Order of the page

1. Header (Guides current).
2. Article header, full container width: breadcrumb `Home > Guides > Receipt OCR`, eyebrow `Guide`, h1, dek, meta
   row.
3. "On this page": right rail at `lg` and up; a closed `details` under the meta row below `lg`.
4. Body sections, each an `h2` with blocks.
5. End matter, in the text column: Questions (FAQ), Sources, How we wrote this, Related.
6. The existing `Cta` band, outside the article.
7. Footer.

**Changed** from the review: Related comes before the CTA band, not after it, so the page ends on one action; and
the FAQ comes before Sources, since readers want answers before the reference list.

### 5.2 Wireframe at 1440

```
+--------------------------------------------------------------------------------------------+
| header                                                                                     |
|                                                                                            |
|   Home > Guides > Receipt OCR                                         mono 12 muted        |
|   GUIDE                                                               mono 12 primary      |
|   Receipt OCR, explained: how it works, where it fails,               h1 44/48, max 880    |
|   and what it costs                                                                        |
|   What a receipt reader does with your photo, how often it is         dek 20/30 muted      |
|   right, and how to tell when it is wrong.                            max 680              |
|   By <OWNER.name>  ·  Updated December 19, 2026  ·  13 min read       mono 13 muted        |
|   -------------------------------------------------------------------------------------    |
|   |<---------------- 680 text column ---------------->|  64  |<-- 240 rail -->|            |
|   Receipt OCR reads a photo or PDF of a receipt and           ON THIS PAGE   sticky top 96 |
|   returns its contents as named fields ...  17/29 fg          What it is     14/20 muted  |
|                                                              What it pulls  current item: |
|   What receipt OCR is, and what it is not   h2 26/34         How it works   none in v1    |
|   - Scanning makes the image ...                             Worked example               |
|                                                              How accurate                 |
|   +---------------------------------------------------+      Where it fails               |
|   | Field      | Example              | Why it is hard |      Other scripts              |
|   |------------+----------------------+----------------|      Privacy                    |
|   | Merchant   | Backerei Sonnensch.. | Logos, legal.. |      Costs                      |
|   +---------------------------------------------------+      How to choose               |
|   caption 14/20 muted                                        Questions                    |
|                                                              Sources                      |
|   ...                                                                                      |
+--------------------------------------------------------------------------------------------+
```

- Container `max-w-5xl` with `px-5`; body grid at `lg`: `grid-cols-[minmax(0,680px)_240px] justify-between gap-x-16`
  (680 + 64 + 240 = 984, the container's inner width).
- **Changed** from the review: every figure, table and code block stays inside the 680 px column. The review allowed
  880 px figures, but a sticky rail sits in the space they would grow into.
- The article header is not inside the grid, so the h1 can use 880 px and break into two lines at 1440.

### 5.3 Wireframe at 390

```
+------------------------------------+
| header                             |
| Home > Guides > Receipt OCR        |  breadcrumb links 44 px tall
| GUIDE                              |
| Receipt OCR, explained:            |  h1 32/38, text-wrap balance
| how it works, where it             |
| fails, and what it costs           |
| What a receipt reader does         |  dek 18/28 muted
| with your photo, ...               |
| By <name> · Updated Dec 19, 2026   |  mono 12, wraps at the dots
| 13 min read                        |
| +--------------------------------+ |
| | On this page       12 sections v| |  details, 48 px summary, closed
| +--------------------------------+ |
| Receipt OCR reads a photo ...      |  16/27 fg
|                                    |
| What receipt OCR is, and ...       |  h2 22/30, 44 px above
| ...                                |
| +--------------------------------+ |
| | Merchant                       | |  stacked table (section 7.3)
| | Example   Backerei Sonnensch.. | |
| | Why hard  Logos, legal names.. | |
| +--------------------------------+ |
+------------------------------------+
```

- 20 px side padding; nothing but code blocks scrolls sideways, and they scroll inside their own box.
- The open `details` shows the same list as the rail, each link `min-h-11`. It stays open after a link is chosen; no
  script.

### 5.4 Light and dark

The layout is identical; only token values change. Measured pairs (WCAG 2.1 AA needs 4.5:1 for text):

| Pair                                                 | Dark       | Light |
| ---------------------------------------------------- | ---------- | ----- |
| `primary` link text on `background`                  | 10.3:1     | 6.0:1 |
| `muted-foreground` on `background`                   | 7.1:1      | 5.9:1 |
| `muted-foreground` on `wash` (callouts, inline code) | 6.4:1      | 5.3:1 |
| `primary` on `wash`                                  | above 10:1 | 5.4:1 |
| `warning` icon on `wash`                             | 10.7:1     | 5.0:1 |

Things to look at in both themes before merge: the receipt image on `card` (a white receipt on the dark card must
keep a hairline edge), the current-item bar in the header, the stacked tables' labels, and the CTA band glow, which
must not sit behind text in light.

## 6. Typography and links

As in the review's table: h1 44/48 (32/38 mobile), dek 20/30 (18/28), h2 26/34 semibold with 56 px above and 12 px
below (22/30 and 44 px on mobile), h3 19/28 with 32 px above (18/26), body 17/29 `foreground` (16/27), caption and
meta 14/20 `muted-foreground`, meta in mono 12 to 13 px.

- DM Sans for all prose. JetBrains Mono only for data: field names, amounts in tables, code, CSV, file names, the
  eyebrow and the meta row. Never a paragraph in mono.
- Body links: `text-primary underline decoration-1 underline-offset-[3px] hover:decoration-2`. Visited links:
  `visited:text-foreground` with the primary underline kept, so visited and unvisited differ by more than shade.
- Headings with an `id` get `scroll-mt-24` so the fixed header never covers a heading reached from the rail.
- `tabular-nums` on the meta row and every numeric cell.

## 7. Blocks

Each block is one small component in `components/content/guide-blocks.tsx`, chosen by the block's `kind`
(section 8).

### 7.1 Paragraph and inline text

A paragraph is a string with three inline marks only: `[text](href)`, `**bold**` and `` `code` ``. A 30-line
function, `renderInline`, turns it into nodes; no Markdown library. Internal links (starting with `/`) use
`next/link`; external links are plain `<a>` in the same tab. Inline code: mono 0.9em, `bg-wash`, hairline border,
`rounded-sm`, 4 px side padding. Unknown marks render as text, and a unit test covers each mark and nesting (none
allowed).

### 7.2 Lists and h3

Unordered lists: 1.5em indent, `marker:text-muted-foreground`, 8 px between items. Ordered lists only for steps
("Test a tool yourself"). An `h3` block can only sit inside a section, so the outline is always h1, h2, h3.

### 7.3 Tables

`DataTable` wraps the `packages/ui` table:

- Columns declare `numeric: true` for right-aligned `font-mono tabular-nums`; text columns are left-aligned sans.
- Header row 13 px semibold `muted-foreground`, sentence case. Hairline row dividers, no stripes, no outer card.
- `caption` below the table (`caption-bottom`), 14/20 muted, saying what the table shows. When the block has
  `checked`, the caption ends with "Checked on December 19, 2026."
- The scroll container is `tabIndex={0}` with `role="region"` and `aria-label` set to the caption, but only gets
  the focus stop when it actually overflows (`scrollWidth > clientWidth`, checked once on mount in a tiny client
  hook; otherwise it is a plain `div`).
- `mobile: "stack"` (records, such as the field table, the checks table, the benchmark, privacy and cost tables):
  below `sm`, each row becomes a block. The first cell is the block's title (15 semibold); the other cells are
  label and value lines, where the label comes from a `data-label` attribute shown with
  `before:content-[attr(data-label)]` in 13 px muted. Because `display` changes drop table semantics in Safari, the
  table, rows, header cells and cells carry explicit `role="table"`, `row`, `columnheader` and `cell`.
- `mobile: "grid"` (tables compared across columns: the compounding table, the misread rupiah table): stays a
  table at 390. These must fit 350 px; the misread table's headers get shorter copy for that: `Line`, `Printed`,
  `Read right`, `Dot as decimal`.

### 7.4 Code, JSON and CSV

`CodeBlock`, extracted from `content-example.tsx`: `Card` with a 12 px mono `muted-foreground` file-name bar
(`receipt.txt`, `extraction.json`, `receipts.csv`), 13/21 mono body, `overflow-x-auto`, `tabIndex={0}`, `aria-label`
equal to the bar text. Text in `foreground`; no syntax colours (one palette for two themes, and it keeps the emerald
accent meaningful). No line numbers. No Copy button in v1.

### 7.5 Callouts

One component, two tones: `note` (lucide `Info`) and `caution` (lucide `TriangleAlert`, icon in `text-warning`).
`bg-wash`, hairline border, `rounded-lg`, 16 px padding, 16 px icon, 15/24 text in `foreground`, optional bold title.
No coloured left border, no emoji. At most two per guide. In the first guide: the "own contribution receipt" naming
note (note) and "The wrong value that still adds up" lead-in (caution). The receipt-bench caveats stay a paragraph.

### 7.6 Pipeline figure

**Changed** from the review and the draft's SVG: the six-step figure is an HTML `<ol>` in a `<figure>`, not an SVG.

- Six steps stay. The worked example refers to "Steps 1 to 3", "Step 4" and so on, so merging to five would break
  the text. The 3 to 5 node rule was for drawn diagrams with arrows; a numbered list carries six without strain.
- Real text means it reflows, zooms, is selectable and needs no second, stacked SVG for phones.
- At `sm` and up: a 3 by 2 grid inside the 680 px column. Each cell: `rounded-lg`, hairline border, `bg-card`,
  16 px padding; first line `1 Photo` in 13 px mono semibold, second line `camera or PDF` in 14 muted, a hairline,
  then `Fails when` in 11 px mono muted and the failure in 14/20 `foreground`. Step 5 (Check) has a `primary`
  border, because it is the step the article is about. The numbers carry the order; no arrows.
- Below `sm`: one column. A 1.5 px hairline track runs down the left at 14 px; each step has a 28 px numbered circle
  on the track (`bg-card`, hairline border; step 5 primary border), and the same three lines to its right.
- `figcaption` under it, 14/20 muted, the draft's caption. No `aria-hidden`, no separate description: the list is
  the text alternative.

### 7.7 Image

The worked example opens with the synthetic `eur-comma` receipt (copied from `packages/bench/fixtures/eur-comma.png`
to `apps/web/public/guides/receipt-ocr/eur-comma.png`, 420 by 326). Shown at its natural width, max 100%, on `card`
with a hairline border and `rounded-lg`, via `next/image` with width and height set, so there is no layout shift.
Alt text from the draft's builder note 3. No zoom on hover.

### 7.8 Inline CTA

One per guide, after "Checks after extraction". A row in `bg-wash`, hairline border, `rounded-lg`, 16 px padding:
the sentence `ReceiptOCR runs these checks on every receipt and flags the ones that fail.` (15/24) and an outline
button `Start free` (44 px tall on phones) to `/sign-up`. At 390 the button goes under the sentence, full width.

### 7.9 Worked example

Not a special component: a section whose blocks are an image, h3 steps, code blocks and a stacked table, in the
draft's order. This keeps the model small.

### 7.10 End matter

- **Questions**: `FaqList` (the existing native `details`), 4 to 8 items. Heading `Questions`, as on use-case pages.
- **Sources**: an `<ol>` in 15/24, each item `Publisher, title` as one link, then the line `Read on December 19,
2026.` in 14 muted above the list. Inline links in the body are the citations; there are no numbered footnotes,
  which jump the reader up and down a phone screen.
- **How we wrote this**: `h2`, then `Written by <OWNER.name>.` linking to `OWNER.url`, then the draft's bullets
  (synthetic receipts, sources read on a date, AI assistance and the author's check, what "Updated" means). The
  meta row's byline links here (`#how-we-wrote-this`).
- **Related**: `h2` `Related`, then the same row component as the hub (title link, one-line description), then
  `All guides` to `/guides`. For the first guide: `/use-cases/expense-reports` and `/use-cases/bookkeeping`.

## 8. Content model

`ContentPage` becomes a union on `collection`, so the existing helpers keep working and each kind keeps its own
required fields. In `lib/content/types.ts`:

```ts
export type ContentCollectionId = "use-cases" | "guides";

export type GuidePage = {
  collection: "guides";
  slug: string; // kebab-case, last URL segment: "receipt-ocr"
  title: string; // without the suffix
  absoluteTitle?: boolean; // true: title is the whole <title>, no " · ReceiptOCR"
  description: string; // 120 to 155 characters
  h1: string;
  navLabel: string; // breadcrumb, footer, related rows: "Receipt OCR"
  dek: string; // one or two sentences under the h1
  published: string; // YYYY-MM-DD, never changes
  updated: string; // YYYY-MM-DD, bumped only when visible content changes
  checked: string; // YYYY-MM-DD the sources were last read
  sections: GuideSection[];
  faqs: ContentFaq[]; // 0 to 6; rendered on the page only (no FAQPage JSON-LD: Google retired FAQ rich results in 2026)
  sources: Array<{ publisher: string; title: string; url: string }>;
  howWeWrote: string[];
  related: string[]; // paths of other content pages
  cta: { heading: string; body: string };
  og: { headline: string; accent: string; caption: string }; // accent at most 24 characters
};

export type GuideSection = { id: string; heading: string; toc?: string; blocks: GuideBlock[] };

export type GuideBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; ordered?: boolean; items: string[] }
  | { kind: "h3"; text: string }
  | { kind: "callout"; tone: "note" | "caution"; title?: string; text: string }
  | {
      kind: "table";
      columns: Array<{ header: string; numeric?: boolean }>;
      rows: string[][];
      caption: string;
      checked?: string;
      mobile: "stack" | "grid";
    }
  | { kind: "code"; label: string; code: string }
  | {
      kind: "pipeline";
      steps: Array<{ name: string; what: string; fails: string }>;
      highlight: number;
      caption: string;
    }
  | { kind: "image"; src: string; width: number; height: number; alt: string; caption?: string }
  | { kind: "cta"; text: string };

export type ContentPage = UseCasePage | GuidePage; // UseCasePage is today's ContentPage, renamed
```

- `id` is set by hand, not slugified from the heading, so links to `#how-accurate` survive a copy edit. `toc` is an
  optional short label for the rail ("How accurate" for "How accurate receipt OCR is").
- Reading time is computed, never typed: words in every `p`, `list`, `h3`, `callout`, table cell, step and FAQ
  answer, divided by 230, rounded up. Code blocks are not counted. The draft's "13 min" is a check on the function,
  not an input.
- `ContentCollection.heroArt` becomes optional; the guides collection has none.
- A unit test (`tests/lib/content/guides.test.ts`) checks for every guide: description length, `title` length with
  or without the suffix at most 60, `id`s unique, every `related` path resolves, `updated >= published`, every
  internal link in `renderInline` text resolves to a known route, and `og.accent` length.

## 9. SEO plumbing

- **Routes**: `app/guides/page.tsx` (hub) and `app/guides/[slug]/page.tsx` with `dynamicParams = false` and
  `generateStaticParams` from `pagesIn("guides")`, the same as use cases. Unknown slugs are the existing 404.
- **Metadata and canonical**: `contentMetadata` passes `absoluteTitle` through and, for guides, a new `article`
  argument to `pageMetadata`: `{ published, modified }`, which sets `openGraph.type: "article"`,
  `publishedTime`, `modifiedTime` and `authors: [OWNER.url]`. Canonical stays the page path.
- **OG image**: `app/guides/opengraph-image.tsx` (headline `ReceiptOCR`, accent `Guides`, caption `How receipt
readers work, and how to check their data`) and `app/guides/[slug]/opengraph-image.tsx`, which looks the guide up
  by slug and calls `renderOgImage(guide.og)`, with `generateImageMetadata` giving `alt: guide.h1`. A segment's file
  image overrides the `DEFAULT_IMAGE` that `pageMetadata` sets, as on `/privacy`.
- **JSON-LD** (`guideJsonLd` in `lib/content/index.ts`), one `@graph`:
  - `BreadcrumbList`: Home, Guides, `navLabel`.
  - `WebPage` with `@id` `#webpage`, as today.
  - `Article`: `@id` `#article`, `headline` (the h1, under 110 characters), `description`, `image` (absolute URL of
    the page's OG image), `datePublished`, `dateModified`, `inLanguage: "en"`, `author` `{ "@id": ids.person }`,
    `publisher` `{ "@id": ids.organization }`, `mainEntityOfPage` `{ "@id": "#webpage" }`, `isPartOf` the website.
  - Stubs for `WebSite`, `WebApplication`, plus new `Person` (`OWNER.name`, `OWNER.url`, `sameAs: [OWNER.github]`) and
    `Organization` (`SITE_NAME`, site URL) stubs, so every `@id` resolves inside the page.
  - The hub keeps `collectionJsonLd` (`CollectionPage` with an `ItemList`).
- **Sitemap**: nothing to add by hand. `contentSitemapEntries` lists the hub (`guidesCollection.updated`) and each
  guide (`updated`) once the collection is in `contentCollections`.
- **llms.txt**: the same. `contentLlmsSections` adds `## Guides`, the hub link and one line per guide with its
  description.
- **Footer**: `contentFooterColumns` adds a Guides column. The grid in `site-footer.tsx` becomes
  `grid-cols-2 sm:grid-cols-3 lg:grid-cols-[1.5fr_repeat(5,1fr)]` (brand plus five columns; at `md` five narrow
  columns would wrap "Freelancers' taxes").
- **e2e**: add `/guides` and `/guides/receipt-ocr` to `CONTENT` in `e2e/seo.spec.ts`, which already checks status,
  title and description length, canonical, OG image and the sitemap.

## 10. Accessibility

| Area          | Rule                                                                                                                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Landmarks     | Skip link `Skip to content` as the first focusable element in the content `Shell` (visible on focus, top left, `bg-background`, ring), targeting `<main id="main">`. The rail is `<nav aria-label="On this page">`; the breadcrumb keeps `aria-label="Breadcrumb"`. |
| Headings      | One h1. Sections are h2, step titles are h3, enforced by the types. End matter headings are h2.                                                                                                                                                                     |
| TOC           | Links to `#id`; each `min-h-11 lg:min-h-8`, focus ring. On phones the `details` summary is 48 px, with the label "On this page" and the count as text, not only an icon. No scroll-spy, so no `aria-current` in the rail in v1.                                     |
| Focus         | Every link and summary: `focus-visible:ring-2 ring-ring`, offset on dark. Order: skip link, header, breadcrumb, byline link, TOC summary or rail, body links in reading order, scrollable regions only when they overflow, FAQ summaries, sources, related, CTA.    |
| Tables        | `caption` on every table; `th scope="col"`; explicit roles on stacked tables (7.3).                                                                                                                                                                                 |
| Code          | Scrollable `pre` is focusable with an `aria-label`, so a keyboard user can scroll it.                                                                                                                                                                               |
| Figures       | Every figure has a `figcaption`; the pipeline is a real list; the receipt image has alt text that states its numbers.                                                                                                                                               |
| Links         | Descriptive text, never "click here" or a bare URL. Visited and unvisited differ (section 6).                                                                                                                                                                       |
| Motion        | None added. Smooth scrolling already applies only under `prefers-reduced-motion: no-preference` (`packages/ui/src/styles.css`). The FAQ `+` rotation is the existing one; add `motion-reduce:transition-none` to it.                                                |
| Targets       | 44 px for breadcrumb links, TOC links on phones, FAQ summaries, the inline CTA button and the header items.                                                                                                                                                         |
| Overflow      | No horizontal page scroll at 390; only code blocks scroll, inside their box.                                                                                                                                                                                        |
| Chat launcher | The 56 px launcher must not cover the last lines. If finding 7's fix has not landed, PR B adds `pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-10` to `SiteFooter`.                                                                                              |
| Zoom          | At 200% zoom on 1440 the layout falls back to the phone layout without clipping.                                                                                                                                                                                    |

## 11. States

| Surface       | State                             | What the reader sees                                                                                                                      |
| ------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Hub           | One guide                         | One row, then the use-cases line and the CTA band.                                                                                        |
| Hub           | Several guides                    | Rows newest first; no pagination below 20.                                                                                                |
| Article       | Normal                            | As in section 5.                                                                                                                          |
| Article       | No FAQ, no sources                | Not allowed: the type requires 4 FAQs and at least one source, so the end matter never has an empty heading.                              |
| Article       | Unknown slug                      | Existing 404 page, now with the public header.                                                                                            |
| TOC on phones | Closed (default) / open           | Summary with a chevron that turns 180 degrees (no rotation under reduced motion); open shows the list in place, pushing the article down. |
| Links         | Default / hover / focus / visited | Underlined primary / thicker underline / ring / foreground text with primary underline.                                                   |
| Code block    | Fits / overflows                  | No focus stop / focus stop with ring, scrolls inside.                                                                                     |
| Theme         | System, Light, Dark               | Same layout; tokens only. The OG image is always dark (it is a PNG for other sites).                                                      |

## 12. Not in scope, on purpose

- Scroll-spy in the rail: needs a client observer on every heading; the rail works without it. Revisit after three
  guides.
- Copy buttons: the blocks are short and selectable. Add with the first guide that has a block people paste.
- Heading anchor links: invisible on phones, and the rail already gives a link to every section.
- Images per guide on the hub, tags, search, pagination, RSS: one guide does not need them.
- Guide text in `llms-full.txt`: the descriptions in `llms.txt` point to the page; full text can come later.
- The draft's failure gallery and cost calculator (builder note 7).

## 13. Decisions for the owner

1. **Header items.** Recommendation: Use cases, Guides, Pricing, FAQ on every public page, legal pages and the 404
   included; How it works and Features leave the home header and stay as home sections and footer links. One header
   means a reader on any page can reach every section the same way (finding 3).
2. **How guide text is written.** Recommendation: typed blocks in a `.ts` file with three inline marks (section 8).
   It needs no new dependency, keeps the rail, reading time, FAQ JSON-LD and llms.txt derived from one source, and
   matches how use-case pages are written. The alternative is MDX: nicer to write long prose in, but it adds packages
   under the 7-day cooldown, build configuration, and a second way of making content pages.
3. **One PR or two.** Recommendation: two, header first (after #359), then guides. Each is under the 800-line target
   and the header change, which touches every public page, gets its own screenshots and review.
4. **Date format.** Recommendation: keep `formatLegalDate`'s "December 19, 2026" on guides, so the site shows one
   format. The draft's prose ("19 December 2026") is edited to match. If the owner prefers day first, which suits an
   international reader, change `formatLegalDate` once for the whole site in a separate small PR.
5. **Title of the first guide.** Recommendation: `absoluteTitle` with `Receipt OCR: How It Works and How Accurate It
Is` (48 characters), without the brand suffix, because the suffix would make it 61 and search results show the
   site name on their own line. Keeping the suffix also passes the e2e limit of 65.
6. **Byline.** Recommendation: show `By <OWNER.name>` in the meta row and in "How we wrote this". The name is already
   public in the footer and the home page's JSON-LD, and a named author with a stated method is what makes a guide
   about accuracy believable.

## Design Review Completion Summary

Ratings: before is the review guidance plus the draft as handed over; after is this spec. Overall is the lowest pass.

```
  +====================================================================+
  |         DESIGN PLAN REVIEW: COMPLETION SUMMARY                     |
  +====================================================================+
  | System Audit         | No DESIGN.md; tokens in packages/ui styles,  |
  |                      | AGENTS.md design source, review guidance.    |
  |                      | UI scope: 2 new pages, header on all public  |
  | Step 0               | 6/10: layout and type set; no content model, |
  |                      | header behaviour, states or SEO wiring       |
  | Pass 1  (Info Arch)  | 6/10 -> 9/10                                 |
  | Pass 2  (States)     | 3/10 -> 9/10                                 |
  | Pass 3  (Journey)    | 6/10 -> 8/10                                 |
  | Pass 4  (AI Slop)    | 7/10 -> 9/10                                 |
  | Pass 5  (Design Sys) | 7/10 -> 9/10                                 |
  | Pass 6  (Responsive) | 5/10 -> 9/10                                 |
  | Pass 7  (Decisions)  | 9 resolved by default, 6 for the owner       |
  +--------------------------------------------------------------------+
  | NOT in scope         | written (6 items)                            |
  | What already exists  | written                                      |
  | TODOS.md updates     | 0 (repo tracks follow-ups in docs/STATUS.md) |
  | Approved Mockups     | 0 generated (non-interactive run)            |
  | Decisions made       | 9 defaults, each marked in the body          |
  | Decisions deferred   | 6 (section 13)                               |
  | Overall design score | 3/10 -> 8/10                                 |
  +====================================================================+
```

Per pass, what moved the score and what keeps it below 10:

- **Pass 1, information architecture.** Added the page order, end matter order, hub contents and the header. Below
  10 because it is a READ surface with one guide: the hub's value grows only with more guides.
- **Pass 2, states.** Added the states table (section 11); the 404 and "one guide" cases were unspecified.
- **Pass 3, journey.** The reader lands from search on a question (first 5 seconds: h1 and dek answer "is this the
  page"), scans with the rail (5 minutes: each h2 answers one query), trusts it through sources and the method
  (long term: dated, checked, named author), and meets one inline CTA and one closing band. Below 10 until the owner
  reads the draft against this flow.
- **Pass 4, AI slop.** Classified as READ. No hard rejections: no hero art, no card grid (the hub is rows), no
  coloured left borders, no decorative glow behind text, mono only for data. The pipeline cells are the one grid of
  bordered tiles; they hold data in order, which earns them.
- **Pass 5, design system.** Every colour is a named token, every primitive is from `packages/ui` or extracted from
  existing content components; the only new components are blocks with no prior equivalent.
- **Pass 6, responsive and accessibility.** Added the 390 layout, stacked tables with roles, the HTML pipeline, skip
  link, focus order, targets and measured contrast. Below 10 until screenshots at 390 and 1440 in both themes exist.

Unresolved decisions are the six in section 13; none blocks the build if the recommendations are taken.

## GSTACK REVIEW REPORT

| Run | Skill              | Mode                            | Status             | Findings                                                                                                           |
| --- | ------------------ | ------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 1   | plan-design-review | non-interactive, defaults taken | done with concerns | 3 changes to the earlier review guidance (end order, 680 px figures, HTML pipeline); 9 defaults; 6 owner decisions |

Outside voices: not run (non-interactive; defaulted to "proceed without"). Mockups: not generated (the comparison
board needs a person).

VERDICT: ready to build once the owner answers or accepts section 13.

**UNRESOLVED DECISIONS:**

- Decisions 1 to 6 in section 13 (header items, content format, PR split, date format, title suffix, byline); each has a recommendation.
