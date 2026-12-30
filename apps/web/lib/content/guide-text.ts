import type { GuideBlock, GuidePage } from "./types";

export type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string };

// One pass, no nesting: inside a mark everything is literal text.
const MARK = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

/** Splits guide text into plain text and its three marks; anything else stays text. */
export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MARK)) {
    if (match.index > last) nodes.push({ kind: "text", text: text.slice(last, match.index) });
    const [, linkText, href, bold, code] = match;
    if (linkText !== undefined && href !== undefined) {
      nodes.push({ kind: "link", text: linkText, href });
    } else if (bold !== undefined) {
      nodes.push({ kind: "bold", text: bold });
    } else if (code !== undefined) {
      nodes.push({ kind: "code", text: code });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push({ kind: "text", text: text.slice(last) });
  return nodes;
}

/** What a reader sees of marked-up text: link targets and mark characters dropped. */
export const visibleText = (text: string) =>
  parseInline(text)
    .map((node) => node.text)
    .join("");

function blockText(block: GuideBlock): string[] {
  switch (block.kind) {
    case "p":
    case "h3":
      return [block.text];
    case "list":
      return block.items;
    case "callout":
      return [block.title ?? "", block.text];
    case "table":
      return block.rows.flat();
    case "pipeline":
      return [block.title, ...block.steps.flatMap((step) => [step.name, step.text])];
    case "figure":
      return [block.title, block.caption];
    case "checklist":
      return block.items.flatMap((item) => [item.check, item.numbers]);
    case "action":
      return [block.label];
    case "code":
    case "image":
      return [];
  }
}

/** Every marked-up string a reader reads in the guide body (code blocks excluded). */
export function guideTexts(guide: GuidePage): string[] {
  return [
    ...guide.lead,
    ...guide.summary.flatMap((point) => [point.value, point.text]),
    ...(guide.leadFigure ? blockText(guide.leadFigure) : []),
    ...guide.sections.flatMap((section) => section.blocks.flatMap(blockText)),
    ...guide.howWeWrote,
  ];
}

const WORDS_PER_MINUTE = 230;

/** Leaves out collapsed tables: they stay closed for most readers and repeat the figure above. */
export function readingMinutes(guide: GuidePage): number {
  const open = guide.sections.map((section) => ({
    ...section,
    blocks: section.blocks.filter((block) => block.kind !== "table" || !block.collapsed),
  }));
  const words = guideTexts({ ...guide, sections: open })
    .map(visibleText)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.ceil(words / WORDS_PER_MINUTE);
}
