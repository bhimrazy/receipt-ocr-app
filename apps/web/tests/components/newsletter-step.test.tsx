import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NewsletterStep } from "@/components/newsletter-step";

vi.mock("@/components/legal-page", () => ({ SlimHeader: () => null }));
vi.mock("@/components/site-footer", () => ({ SiteFooter: () => null }));
vi.mock("@/components/support-widget", () => ({ SupportWidget: () => <i>support-widget</i> }));

const page = (step: "confirm" | "unsubscribe", result?: string) =>
  renderToStaticMarkup(
    <NewsletterStep
      action={async () => {}}
      list={undefined}
      result={result}
      step={step}
      token={result ? undefined : "t"}
    />,
  );

describe("NewsletterStep", () => {
  it("tells someone who opted out how to join again, with the support form on the page", () => {
    for (const html of [page("unsubscribe", "done"), page("confirm", "opted_out")]) {
      expect(html).toContain("Want these emails again later?");
      expect(html).toContain("support-widget");
    }
    expect(page("confirm", "opted_out")).toContain("This address is unsubscribed");
  });

  it("doesn't on the other steps", () => {
    for (const html of [page("confirm"), page("confirm", "done"), page("confirm", "expired")]) {
      expect(html).not.toContain("Want these emails again later?");
      expect(html).not.toContain("support-widget");
    }
  });
});
