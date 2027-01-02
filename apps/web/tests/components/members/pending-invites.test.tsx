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
            inviterId: "u1",
            email: "pat@example.com",
            role: "member",
            expiresAt: new Date("2027-01-05"),
            usable,
          },
        ]}
      />,
    );

  it("offers the link only while it can be accepted, and says what to do otherwise", () => {
    const works = render(true);
    expect(works).toContain("Copy link");
    expect(works).toContain("Expires");
    expect(works).not.toContain("No longer works");
    const refused = render(false);
    expect(refused).not.toContain("Copy link");
    expect(refused).not.toContain("Expires");
    expect(refused).toContain("No longer works");
    expect(refused).toContain("Cancel it, then send a new invite to this address.");
    expect(refused).toContain("Cancel invite");
  });
});
