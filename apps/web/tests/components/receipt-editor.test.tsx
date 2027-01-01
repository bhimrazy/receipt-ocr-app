import type { ReceiptWithItems } from "@receipt-ocr/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/receipts/r1",
}));

const { ReceiptEditor } = await import("@/components/receipt-editor");

const line = (id: string, fields: object = {}) => ({
  id,
  name: "Mustard oil 1 L",
  quantity: 2,
  unitPrice: "345.00",
  totalPrice: "690.00",
  ...fields,
});

function render(items: object[], fields: object = {}, startLine?: string) {
  const receipt = {
    id: "r1",
    status: "completed",
    merchant: "Sample Bazaar",
    receiptDate: "2026-12-27",
    currency: "NPR",
    total: "690.00",
    reviewReasons: [],
    reviewedAt: null,
    createdAt: new Date("2026-12-27T10:00:00Z"),
    updatedAt: new Date("2026-12-27T10:00:00Z"),
    items,
    ...fields,
  } as unknown as ReceiptWithItems;
  return renderToStaticMarkup(
    <ReceiptEditor
      onCancel={vi.fn()}
      onLoadLatest={vi.fn()}
      onSaved={vi.fn()}
      receipt={receipt}
      refreshing={false}
      startLine={startLine}
    />,
  ).replaceAll("\u00a0", " ");
}

const off = line("b", { totalPrice: "790.00" });

describe("line items in the edit form", () => {
  it("shows each line as one button that says what it holds, and what is wrong", () => {
    const html = render([line("a"), off]);
    expect(html).toContain('aria-label="Line 1: Mustard oil 1 L, 2 × 345.00, Rs 690.00. Edit"');
    expect(html).toContain(
      'aria-label="Line 2: Mustard oil 1 L, 2 × 345.00, Rs 790.00. 2 × 345.00 is 690.00, not 790.00. Edit"',
    );
    expect(html).not.toContain("<fieldset");
  });

  it("doesn't mark a line on a receipt someone has reviewed", () => {
    const reviewedAt = new Date("2026-12-28T10:00:00Z");
    expect(render([off], { reviewedAt })).not.toContain("not 790.00");
  });

  it("opens the line it was sent to, with labelled fields and the amount its numbers give", () => {
    const html = render([line("a"), off], {}, "b");
    expect(html).toContain("Line 2 of 2</legend>");
    for (const field of ["name", "quantity", "unitPrice", "totalPrice"])
      expect(html).toContain(`for="line-b-${field}"`);
    expect(html).toContain("Use Rs 690.00");
    expect(html).toContain("Done</button>");
  });

  it("says when there are no lines, and when there is no room for another", () => {
    const none = render([]);
    expect(none).toContain("No line items were found on this receipt.");
    expect(none).toContain("Add line");
    const full = render(Array.from({ length: 300 }, (_, i) => line(`l${i}`)));
    expect(full).toContain("A receipt can have up to 300 lines.");
    expect(full).not.toContain("Add line");
  });

  it("keeps the result in the bar with Save", () => {
    const bar = (html: string) => html.slice(html.indexOf('data-slot="save-bar"'));
    expect(bar(render([line("a")]))).toContain("Totals match");
    const wrong = bar(render([off]));
    expect(wrong).toContain("The line is Rs 100.00 more than the total");
    expect(wrong).toContain("Save changes</button>");
  });
});
