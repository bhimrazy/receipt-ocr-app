import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PendingInvites } from "@/components/members/pending-invites";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("PendingInvites", () => {
  const render = (usable: boolean) =>
    renderToStaticMarkup(
      <PendingInvites
        invitations={[
          {
            id: "i1",
            email: "pat@example.com",
            role: "member",
            expiresAt: new Date("2027-01-05"),
            usable,
          },
        ]}
      />,
    );

  it("offers the link only while it can be accepted, and says what to do otherwise", () => {
    expect(render(true)).toContain("Copy link");
    expect(render(true)).not.toContain("Send a new one to replace it");
    expect(render(false)).not.toContain("Copy link");
    expect(render(false)).toContain("Send a new one to replace it");
    expect(render(false)).toContain("Cancel invite");
  });
});
