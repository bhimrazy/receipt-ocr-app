import type { ReceiptWithItems } from "@receipt-ocr/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { DuplicateNotice, ReceiptChecks, ReceiptReviewProvider, ReviewStateBadge, reviewFailure } =
  await import("@/components/receipt-review");

const receipt = (fields: Partial<ReceiptWithItems> = {}) =>
  ({
    id: "r1",
    reviewReasons: ["no_date"],
    reviewedAt: null,
    reviewer: null,
    ...fields,
  }) as ReceiptWithItems;

const withReview = (receipt: ReceiptWithItems, children: React.ReactNode) =>
  renderToStaticMarkup(
    <ReceiptReviewProvider receipt={receipt} viewerName="Test User">
      {children}
    </ReceiptReviewProvider>,
  );

const render = (props: { receipt: ReceiptWithItems; checks?: string[]; canEdit?: boolean }) =>
  withReview(
    props.receipt,
    <ReceiptChecks
      canEdit={props.canEdit ?? true}
      checks={props.checks ?? ["No date was found."]}
      likely="confirm"
    />,
  );

describe("ReviewStateBadge", () => {
  it("shows Needs review until the receipt is reviewed, then Reviewed", () => {
    const unreviewed = withReview(receipt(), <ReviewStateBadge />);
    expect(unreviewed).toContain("Needs review");
    expect(unreviewed).not.toContain("Reviewed");

    const reviewed = withReview(
      receipt({ reviewedAt: new Date("2026-11-10T09:00:00Z"), reviewer: { name: "Test User" } }),
      <ReviewStateBadge />,
    );
    expect(reviewed).toContain(">Reviewed</span>");
    expect(reviewed).not.toContain("Needs review");
  });

  it("says Not reviewed for a receipt that passed its checks", () => {
    expect(withReview(receipt({ reviewReasons: [] }), <ReviewStateBadge />)).toContain(
      "Not reviewed",
    );
  });
});

describe("ReceiptChecks", () => {
  it("offers Looks right to editors, and no close button that would mark it reviewed", () => {
    const html = render({ receipt: receipt() });
    expect(html).toContain("Check before you use this");
    expect(html).toContain("No date was found.");
    expect(html).toContain("Looks right");
    expect(html).toContain("Looks right marks this receipt reviewed.");
    expect(html).not.toContain("Mark as reviewed");
  });

  it("shows the checks without review controls to someone who can't edit", () => {
    const html = render({ receipt: receipt(), canEdit: false });
    expect(html).toContain("No date was found.");
    expect(html).not.toContain("Looks right");
    expect(html).not.toContain("Mark as reviewed");
  });

  it("replaces the card with who reviewed it and when, with Undo for editors", () => {
    const reviewed = receipt({
      reviewedAt: new Date("2026-11-10T09:00:00Z"),
      reviewer: { name: "Test User" },
    });
    const html = render({ receipt: reviewed });
    expect(html).not.toContain("Check before you use this");
    expect(html).toContain("Reviewed by Test User");
    expect(html).toContain("10 Nov 2026");
    expect(html).toContain(">Undo</button>");
    expect(render({ receipt: reviewed, canEdit: false })).not.toContain("Undo");
  });

  it("says Reviewed without a name once the reviewer's account is gone", () => {
    const html = render({ receipt: receipt({ reviewedAt: new Date("2026-11-10T09:00:00Z") }) });
    expect(html).toContain("Reviewed");
    expect(html).not.toContain("Reviewed by");
  });

  it("renders nothing for an unreviewed receipt with no checks", () => {
    expect(render({ receipt: receipt(), checks: [] })).toBe("");
  });
});

describe("DuplicateNotice", () => {
  it("links to the other receipt and offers Not a duplicate to editors", () => {
    const html = withReview(
      receipt(),
      <DuplicateNotice canEdit duplicateOf="older-id" receiptId="r1" />,
    );
    expect(html).toContain("Possible duplicate");
    expect(html).toContain('href="/app/receipts/older-id"');
    expect(html).toContain("Not a duplicate");
  });

  it("says no receipt matches now, never why, and has no action for someone who can't edit", () => {
    const html = withReview(
      receipt(),
      <DuplicateNotice canEdit={false} duplicateOf={null} receiptId="r1" />,
    );
    expect(html).toContain("None matches this one now.");
    expect(html).not.toContain("deleted");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("Not a duplicate");
  });
});

describe("the filled button", () => {
  const filled = (html: string) =>
    [...html.matchAll(/<(?:button|a)[^>]*class="([^"]*)"[^>]*>(.*?)<\/(?:button|a)>/g)]
      .filter(([, classes]) => classes!.split(" ").includes("bg-primary"))
      .map(([, , content]) => content!.replace(/<[^>]*>/g, ""));

  it("is the likely answer to the checks, and none while the edit form is open", () => {
    const card = (likely: "correct" | "confirm" | null, onCorrect?: () => void) =>
      withReview(
        receipt(),
        <ReceiptChecks
          canEdit
          checks={["No date was found."]}
          likely={likely}
          onCorrect={onCorrect}
        />,
      );
    expect(filled(card("confirm", () => {}))).toEqual(["Looks right"]);
    expect(filled(card("correct", () => {}))).toEqual(["Correct details"]);
    expect(filled(card(null, () => {}))).toEqual([]);
    expect(filled(card("confirm"))).toEqual([]);
  });

  it("is the way to settle a possible duplicate when that is the only thing to check", () => {
    const notice = (duplicateOf: string | null, primary: boolean) =>
      filled(
        withReview(
          receipt(),
          <DuplicateNotice canEdit duplicateOf={duplicateOf} primary={primary} receiptId="r1" />,
        ),
      );
    expect(notice("older-id", true)).toEqual(["Open the other receipt"]);
    expect(notice(null, true)).toEqual(["Not a duplicate"]);
    expect(notice("older-id", false)).toEqual([]);
    expect(notice(null, false)).toEqual([]);
  });
});

describe("reviewFailure", () => {
  it("doesn't offer a retry that can't work", () => {
    expect(reviewFailure(404)).toMatch(/deleted, or you can no longer change it/);
    expect(reviewFailure(null)).toBe("Check your connection and try again.");
    expect(reviewFailure(500)).toBe("Try again.");
  });
});
