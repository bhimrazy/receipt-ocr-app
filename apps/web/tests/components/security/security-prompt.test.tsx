import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/app" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/app/app/settings/security/actions", () => ({ dismissSecurityPromptAction: vi.fn() }));

const { SecurityPrompt } = await import("@/components/security/security-prompt");

const on = (path: string) => {
  pathname.current = path;
  return renderToStaticMarkup(<SecurityPrompt />);
};

describe("SecurityPrompt", () => {
  it("waits for the next page after an upload, and stays off the page it links to", () => {
    expect(on("/app/upload")).toBe("");
    expect(on("/app/settings/security")).toBe("");
    expect(on("/app/receipts")).toContain("Add a passkey");
  });
});
