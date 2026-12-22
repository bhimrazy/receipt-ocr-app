import { STALE_MESSAGE, type ReceiptWithItems } from "@receipt-ocr/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  EXTRACTION_CANCELLED_MESSAGE,
  EXTRACTION_TIMED_OUT_MESSAGE,
} from "../../../../packages/core/src/jobs/kinds/receipt-extract";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/receipts/r1",
}));

const { ReceiptResult } = await import("@/components/receipt-result");

const item = {
  id: "i1",
  receiptId: "r1",
  name: "Smudged item",
  quantity: 1,
  unitPrice: "10.00",
  totalPrice: "10.00",
  confidence: "0.5000",
  position: 0,
};

const receipt = (fields: Partial<ReceiptWithItems> = {}) =>
  ({
    id: "r1",
    status: "completed",
    merchant: "Test Shop",
    receiptDate: "2026-10-01",
    receiptDateCalendar: null,
    category: "Groceries",
    currency: "USD",
    total: "10.80",
    subtotal: null,
    tax: null,
    tip: null,
    discount: null,
    serviceCharge: null,
    invoiceNumber: null,
    merchantTaxId: null,
    reviewReasons: ["no_date"],
    reviewedAt: null,
    reviewer: null,
    attempts: 1,
    createdAt: new Date("2026-10-01T12:00:00Z"),
    imageObjectKey: "r1.jpg",
    items: [item],
    ...fields,
  }) as unknown as ReceiptWithItems;

const render = (r: ReceiptWithItems, shared = false, canEdit = true) =>
  renderToStaticMarkup(
    <ReceiptResult
      canEdit={canEdit}
      receipt={r}
      shared={shared}
      timeZone="Asia/Kathmandu"
      viewerName="Test User"
    />,
  );

describe("ReceiptResult", () => {
  it("says when it was added in the viewer's zone, and by whom in a shared workspace", () => {
    expect(render(receipt())).toContain("Added 1 Oct 2026, 17:45");
    expect(render(receipt({ uploader: { name: "Asha" } }), true)).toContain(
      "Added 1 Oct 2026, 17:45 · by Asha",
    );
    expect(render(receipt({ status: "processing" }))).toContain("Added 1 Oct 2026, 17:45");
  });

  it("offers Try again only to someone who may retry, and says who can otherwise", () => {
    const failed = receipt({ status: "failed", uploader: { name: "Asha" } });
    expect(render(failed, true)).toContain("Try again");

    const other = render(failed, true, false);
    expect(other).not.toContain("Try again");
    expect(other).toContain("Only Asha, or a workspace owner or admin, can try this photo again.");
    expect(render(receipt({ status: "failed", uploader: null }), true, false)).toContain(
      "Only a workspace owner or admin can try this photo again.",
    );
    expect(render({ ...failed, attempts: 3 }, true, false)).toContain("was tried 3 times");

    for (const errorMessage of [
      STALE_MESSAGE,
      EXTRACTION_CANCELLED_MESSAGE,
      EXTRACTION_TIMED_OUT_MESSAGE,
    ]) {
      expect(render({ ...failed, errorMessage }, true)).toContain(errorMessage);
      expect(render({ ...failed, errorMessage }, true, false)).not.toContain("Try again");
      expect(render({ ...failed, errorMessage, attempts: 3 }, true)).not.toContain("Try again");
    }
  });

  it("marks lines whose numbers disagree until the receipt is reviewed", () => {
    const off = { ...item, totalPrice: "20.00", needsCheck: true };
    const unreviewed = render(receipt({ items: [off] }));
    expect(unreviewed).toContain("Check this line against the photo");
    expect(unreviewed).toContain("Marked lines don&#x27;t add up.");

    const reviewed = render(
      receipt({ items: [off], reviewedAt: new Date(), reviewer: { name: "Test User" } }),
    );
    expect(reviewed).not.toContain("Check this line against the photo");
    expect(reviewed).not.toContain("Marked lines don&#x27;t add up.");
    expect(reviewed).not.toContain("bg-warning/5");
  });

  it("does not mark a line that adds up, whatever the model's confidence", () => {
    const html = render(receipt());
    expect(html).not.toContain("Check this line against the photo");
    expect(html).not.toContain("Marked lines");
  });

  it("links back to Receipts and has no raw extraction block", () => {
    const html = render(receipt());
    expect(html).toContain("Receipts</a>");
    expect(html).not.toContain("Raw extraction");
  });

  it("shows no currency, and no symbol on amounts, when none was read", () => {
    const html = render(receipt({ currency: null, total: "12.50", subtotal: "10.00" }));
    expect(html).not.toContain("USD");
    expect(html).not.toContain("$");
    expect(html).toContain("12.50");
    expect(html).toMatch(/Currency<\/dt><dd[^>]*><span[^>]*>Not found/);

    expect(render(receipt({ currency: "EUR", total: "12.50" }))).toContain("12.50");
    expect(render(receipt({ currency: "USD", total: "12.50" }))).toContain("$12.50");
  });

  it("shows only the optional fields the receipt has", () => {
    const sparse = render(receipt());
    for (const label of ["Merchant", "Date", "Category", "Currency", "Total"])
      expect(sparse).toContain(`>${label}<`);
    for (const label of ["Subtotal", "Tax", "Tip", "Discount", "Service charge", "Bill number"])
      expect(sparse).not.toContain(`>${label}<`);

    const full = render(receipt({ subtotal: "10.00", tax: "0.80", invoiceNumber: "INV-1" }));
    for (const label of ["Subtotal", "Tax", "Bill number"]) expect(full).toContain(`>${label}<`);
    expect(full).not.toContain(">Tip<");
  });
});
