import { DEFAULT_PLANS } from "@receipt-ocr/core/plans";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanLimitsForm } from "@/app/admin/settings/plan-limits-form";
import { UnreadableAlert } from "@/app/admin/settings/unreadable-alert";

vi.mock("@/app/admin/actions", () => ({ savePlansAction: vi.fn() }));
vi.mock("@/components/step-up/step-up", () => ({ withStepUp: vi.fn() }));

describe("a settings row that can't be read", () => {
  it("is announced with what is in use instead, and absent for a good row", () => {
    const html = renderToStaticMarkup(<UnreadableAlert source="last_read" what="plan limits" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("The saved plan limits can&#x27;t be read");
    expect(html).toContain("the last plan limits this server could read");
    expect(renderToStaticMarkup(<UnreadableAlert source={undefined} what="plan limits" />)).toBe(
      "",
    );
  });

  it("doesn't call the whole chain unreadable when some models are still in use", () => {
    const html = renderToStaticMarkup(
      <UnreadableAlert source="readable_steps" what="OCR models" />,
    );
    expect(html).toContain("Some saved OCR models can&#x27;t be read");
    expect(html).toContain("only the saved OCR models it can still read");
  });

  it("lets the values in use be saved unchanged, to replace the row", () => {
    const submit = (unreadable: boolean) =>
      renderToStaticMarkup(
        <PlanLimitsForm current={DEFAULT_PLANS} defaults={DEFAULT_PLANS} unreadable={unreadable} />,
      ).match(/<button[^>]*type="submit"[^>]*>/)![0];
    expect(submit(false)).toContain("disabled");
    expect(submit(true)).not.toMatch(/ disabled=""/);
  });
});
