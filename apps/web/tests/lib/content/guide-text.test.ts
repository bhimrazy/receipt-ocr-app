import { describe, expect, it } from "vitest";
import { guidePages } from "@/lib/content/guides";
import { guideTexts, parseInline, readingMinutes, visibleText } from "@/lib/content/guide-text";
import type { GuidePage } from "@/lib/content/types";

describe("parseInline", () => {
  it("keeps plain text as one node", () => {
    expect(parseInline("No marks here.")).toEqual([{ kind: "text", text: "No marks here." }]);
  });

  it("reads links, bold and code in order", () => {
    expect(parseInline("See [the policy](/privacy), **bold** and `25,15`.")).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", text: "the policy", href: "/privacy" },
      { kind: "text", text: ", " },
      { kind: "bold", text: "bold" },
      { kind: "text", text: " and " },
      { kind: "code", text: "25,15" },
      { kind: "text", text: "." },
    ]);
  });

  it("does not nest marks: inside one, the others are literal", () => {
    expect(parseInline("**[a](/b)**")).toEqual([{ kind: "bold", text: "[a](/b)" }]);
    expect(parseInline("`**x**`")).toEqual([{ kind: "code", text: "**x**" }]);
  });

  it("leaves unclosed or unknown marks as text", () => {
    for (const text of ["**open", "a `tick", "[text](no spaces allowed)", "_italic_"]) {
      expect(visibleText(text)).toBe(text);
    }
  });

  it("visible text drops link targets and mark characters", () => {
    expect(visibleText("[ReceiptOCR](/) has a **free** plan, `CSV`.")).toBe(
      "ReceiptOCR has a free plan, CSV.",
    );
  });
});

describe("readingMinutes", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
  const guide = (blocks: GuidePage["sections"][number]["blocks"]) =>
    ({
      lead: [],
      summary: [],
      howWeWrote: [],
      sections: [{ id: "a", heading: "A", blocks }],
    }) as unknown as GuidePage;

  it("counts prose at 230 words a minute, rounded up", () => {
    expect(readingMinutes(guide([{ kind: "p", text: words(230) }]))).toBe(1);
    expect(readingMinutes(guide([{ kind: "p", text: words(231) }]))).toBe(2);
  });

  it("counts lists, tables and steps but not code or link targets", () => {
    const g = guide([
      { kind: "list", items: [words(100)] },
      {
        kind: "table",
        columns: [{ header: "x" }],
        rows: [[words(100)]],
        caption: "",
        mobile: "grid",
      },
      { kind: "pipeline", title: "", steps: [{ name: "a", text: words(29) }] },
      { kind: "code", label: "x", code: words(1000) },
      { kind: "p", text: "[one](https://example.com/a/very/long/url)" },
    ]);
    expect(guideTexts(g).map(visibleText).join(" ").split(/\s+/)).toHaveLength(231);
    expect(readingMinutes(g)).toBe(2);
  });

  it("leaves out a collapsed table, which repeats a figure", () => {
    const minutes = (collapsed?: string) =>
      readingMinutes(
        guide([
          { kind: "p", text: "word" },
          {
            kind: "table",
            columns: [{ header: "x" }],
            rows: [[words(300)]],
            caption: "",
            mobile: "grid",
            collapsed,
          },
        ]),
      );
    expect(minutes()).toBe(2);
    expect(minutes("See the numbers")).toBe(1);
  });

  it("the first guide reads in 10 to 14 minutes", () => {
    expect(readingMinutes(guidePages[0]!)).toBeGreaterThanOrEqual(10);
    expect(readingMinutes(guidePages[0]!)).toBeLessThanOrEqual(14);
  });
});
