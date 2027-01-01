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

  it("shows how a line adds up when that says more than its amount", () => {
    const html = render(
      receipt({
        items: [
          { ...item, quantity: 0.75, unitPrice: "4.00", totalPrice: "3.00" },
          { ...item, id: "i2", quantity: 2, unitPrice: null },
          { ...item, id: "i3" },
        ],
      }),
    );
    expect(html).toContain("0.75 × 4.00<");
    expect(html).toContain(">× 2<");
    expect(html).not.toContain("1 × 10.00");
    expect(html).toContain("3 lines add up to $23.00.");
  });

  it("says when the lines miss a subtotal that the totals check passes", () => {
    const html = render(receipt({ subtotal: "9.00", tax: "1.80" }));
    expect(html).toContain("1 line adds up to $10.00. That is $1.00 more than the subtotal.");
  });

  it("marks lines whose numbers disagree until the receipt is reviewed", () => {
    const off = { ...item, totalPrice: "20.00", needsCheck: true };
    const imageUrl = "https://files.test/r1.jpg";
    const unreviewed = render(receipt({ imageUrl, items: [off] }));
    expect(unreviewed).toContain("1 × 10.00 is 10.00, not 20.00.");
    const unread = { ...item, totalPrice: null, needsCheck: true };
    expect(render(receipt({ imageUrl, items: [unread] }))).toContain("No amount was read.");

    const reviewed = render(
      receipt({ items: [off], reviewedAt: new Date(), reviewer: { name: "Test User" } }),
    );
    expect(reviewed).not.toContain("is 10.00, not 20.00.");
    expect(reviewed).not.toContain("bg-warning/5");
  });

  it("does not mark a line that adds up, whatever the model's confidence", () => {
    expect(render(receipt())).not.toContain("inset_3px");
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

  const filled = (html: string) =>
    [...html.matchAll(/<(?:button|a)[^>]*class="([^"]*)"[^>]*>(.*?)<\/(?:button|a)>/g)]
      .filter(([, classes]) => classes!.split(" ").includes("bg-primary"))
      .map(([, , content]) => content!.replace(/<[^>]*>/g, ""));

  it("fills the likely answer while flagged and Export CSV otherwise, never both", () => {
    expect(filled(render(receipt()))).toEqual(["Correct details"]);
    expect(filled(render(receipt({ reviewReasons: ["date_conflict"] })))).toEqual(["Looks right"]);
    expect(filled(render(receipt({ reviewReasons: ["totals_mismatch"], total: "99.00" })))).toEqual(
      [],
    );
    // Once per breakpoint: beside the title on desktop, below the checks on phones.
    const exports = ["Export CSV", "Export CSV"];
    expect(filled(render(receipt({ reviewReasons: [] })))).toEqual(exports);
    expect(filled(render(receipt({ reviewedAt: new Date() })))).toEqual(exports);
    expect(filled(render(receipt(), true, false))).toEqual([]);
  });

  it("puts the checks above Export CSV on phones", () => {
    const html = render(receipt());
    const phoneExport = html.search(
      /<button[^>]*[" ]md:hidden[^>]*>(?:(?!<\/button>).)*Export CSV/,
    );
    expect(phoneExport).toBeGreaterThan(html.indexOf("Check before you use this"));
  });

  it("shows the sum and the difference by a total that doesn't match, until it is reviewed", () => {
    const off = { subtotal: "10.00", tax: "0.80", total: "12.00" };
    const html = render(receipt({ ...off, reviewReasons: ["totals_mismatch"] }));
    expect(html).toContain("Doesn&#x27;t match the other amounts");
    expect(html).toContain("Subtotal + tax");
    expect(html).toContain("$10.80");
    expect(html).toContain("Total is higher by");
    expect(html).toContain("$1.20");

    const reviewed = render(
      receipt({ ...off, reviewReasons: ["totals_mismatch"], reviewedAt: new Date() }),
    );
    expect(reviewed).not.toContain("Total is higher by");
    expect(reviewed).not.toContain("Doesn&#x27;t match the other amounts");
  });

  it("marks a missing field with an icon and words only when that is a reason to check", () => {
    const field = (html: string) => html.match(/>Merchant<\/dt><dd[^>]*>(.*?)<\/dd>/)?.[1];
    const flagged = field(render(receipt({ merchant: null, reviewReasons: ["no_merchant"] })))!;
    expect(flagged).toContain("<svg");
    expect(flagged.match(/Not found/g)).toHaveLength(1);
    expect(flagged).toContain("text-warning");
    expect(field(render(receipt({ merchant: null, reviewReasons: [] })))).not.toContain("<svg");
  });

  it("shows the end of the photo on phones when only the total needs a check", () => {
    const crop = (reviewReasons: string[]) =>
      render(receipt({ reviewReasons, imageUrl: "https://files.test/r1.jpg" })).match(
        /object-(top|bottom)/,
      )?.[1];
    expect(crop(["totals_mismatch"])).toBe("bottom");
    expect(crop(["totals_mismatch", "no_date"])).toBe("top");
    expect(crop([])).toBe("top");
  });

  it("sends people to the paper receipt when the file can't be shown", () => {
    const flagged = { reviewReasons: ["date_conflict"] };
    const gone = render(receipt(flagged));
    expect(gone).toContain("Check the date against the paper receipt.");
    expect(render(receipt({ ...flagged, imageUrl: "https://files.test/r1.jpg" }))).toContain(
      "Check the date against the photo.",
    );
  });

  it("tells someone who can't edit who can, and offers them no controls", () => {
    const html = render(receipt({ uploader: { name: "Asha" } }), true, false);
    expect(html).toContain(
      "Only Asha, or a workspace owner or admin, can change or review this receipt.",
    );
    expect(html).not.toContain("Edit details");
    expect(html).not.toContain("Edit line items");
    expect(html).not.toContain("Looks right");
    expect(render(receipt({ uploader: null }), true, false)).toContain(
      "Only a workspace owner or admin can change or review this receipt.",
    );
    expect(render(receipt({ uploader: { name: "Asha" } }), true)).not.toContain("Only Asha");
  });
});
