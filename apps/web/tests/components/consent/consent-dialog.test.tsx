import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConsentDialog } from "@/components/consent/consent-dialog";
import { useConsent } from "@/lib/consent/store";

vi.mock("@/lib/consent/store", () => ({ closeConsentSettings: vi.fn(), useConsent: vi.fn() }));
// The real one renders into a portal, which static markup leaves out.
vi.mock("@receipt-ocr/ui/components/dialog", () => {
  const Inline = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Inline,
    DialogContent: Inline,
    DialogDescription: Inline,
    DialogFooter: Inline,
    DialogHeader: Inline,
    DialogTitle: Inline,
  };
});

describe("cookie settings under a browser privacy signal", () => {
  it.each([
    ["Global Privacy Control", { gpc: true, dnt: false }],
    ["Do Not Track", { gpc: false, dnt: true }],
  ])("names %s and leaves nothing to save", (name, signals) => {
    vi.mocked(useConsent).mockReturnValue({
      hydrated: true,
      record: null,
      signals,
      dialogOpen: true,
      justSaved: null,
    });
    const html = renderToStaticMarkup(
      <ConsentDialog features={{ googleAnalytics: false, postHog: true, visitCounts: true }} />,
    );
    expect(html).toContain(`Your browser sends a ${name} signal, so analytics is off.`);
    expect(html).toContain("Close</button>");
    expect(html).not.toContain("Save</button>");
  });
});
