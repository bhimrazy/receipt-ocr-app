import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DeleteWorkspaceCard } from "@/components/members/delete-workspace-card";
import { LeaveWorkspaceCard } from "@/components/members/leave-workspace-card";
import { MembersTable } from "@/components/members/members-table";
import type { Role } from "@/components/members/roles";
import type { LeaveBlocker, WorkspaceSubscription } from "@/lib/workspace-exit";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

/** The text a reader sees, without the icons and tags. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'")
    .trim();
const button = (html: string, label: string) =>
  new RegExp(`<button[^>]*>(?:<svg.*?</svg>)?${label}</button>`).test(html);

describe("LeaveWorkspaceCard", () => {
  const render = (blockers: LeaveBlocker[]) =>
    renderToStaticMarkup(
      <LeaveWorkspaceCard
        blockers={blockers}
        invitesWaiting={false}
        name="Acme"
        next="Home"
        organizationId="o1"
      />,
    );

  it("offers the button only when leaving would work", () => {
    expect(button(render([]), "Leave workspace")).toBe(true);
    for (const blockers of [["only-owner"], ["you-pay"], ["only-owner", "you-pay"]] as const) {
      expect(button(render([...blockers]), "Leave workspace")).toBe(false);
    }
  });

  it("says what to do about each reason", () => {
    expect(text(render(["only-owner"]))).toContain(
      "You're the only owner. Make someone else an owner",
    );
    expect(text(render(["you-pay"]))).toContain(
      "Cancel it in Plan and billing, then come back here.",
    );
    expect(text(render(["only-owner", "you-pay"]))).toContain(
      "Before you can leave: make someone else an owner under Members above, and cancel Pro in Plan and billing.",
    );
  });
});

describe("DeleteWorkspaceCard", () => {
  const render = (subscription: WorkspaceSubscription, receipts = 3) =>
    renderToStaticMarkup(
      <DeleteWorkspaceCard
        free={false}
        name="Acme"
        next={null}
        organizationId="o1"
        others={1}
        receipts={receipts}
        subscription={subscription}
      />,
    );
  const offers = (html: string) => button(html, "Delete workspace");

  it("offers a CSV of the receipts, without promising the photos", () => {
    const some = text(render({ payer: null, paidUntil: null }));
    expect(some).toContain(
      "You can export a CSV of the receipt details first, but it doesn't include the photos.",
    );
    expect(text(render({ payer: null, paidUntil: null }, 0))).not.toContain("CSV");
  });

  it("offers the button, with what ends early when Pro is already cancelled", () => {
    expect(offers(render({ payer: null, paidUntil: null }))).toBe(true);
    const paid = render({ payer: null, paidUntil: "31 Jan 2027" });
    expect(offers(paid)).toBe(true);
    expect(text(paid)).toContain(
      "Pro is paid until 31 Jan 2027. Deleting the workspace ends it now.",
    );
  });

  it.each([
    [{ kind: "you" }, "Cancel it in Plan and billing, then come back here."],
    [
      { kind: "other", email: "pat@example.com" },
      "Ask pat@example.com, who subscribed, to cancel it.",
    ],
    [{ kind: "gone" }, "Write to us to cancel it."],
  ] as const)("says who cancels Pro first: %o", (payer, words) => {
    const html = render({ payer, paidUntil: null });
    expect(offers(html)).toBe(false);
    expect(text(html)).toContain(`This workspace has a Pro subscription. ${words}`);
  });
});

describe("MembersTable", () => {
  const people = [
    { id: "m1", userId: "u1", role: "owner", name: "Olive", email: "olive@example.com" },
    { id: "m2", userId: "u2", role: "owner", name: "Otto", email: "otto@example.com" },
    { id: "m3", userId: "u3", role: "admin", name: "Mona", email: "mona@example.com" },
    { id: "m4", userId: "u4", role: "member", name: "Max", email: "max@example.com" },
  ] satisfies React.ComponentProps<typeof MembersTable>["members"];
  const controls = (viewerRole: Role, currentUserId: string) => {
    const html = renderToStaticMarkup(
      <MembersTable
        currentUserId={currentUserId}
        members={people}
        organizationId="o1"
        viewerRole={viewerRole}
        workspaceName="Acme"
      />,
    );
    const named = (prefix: string) =>
      [...html.matchAll(new RegExp(`aria-label="${prefix} ([a-z]+)@`, "g"))].map((m) => m[1]);
    return { roles: named("Role for"), removes: named("Remove") };
  };

  it("gives a manager no controls on an owner's row", () => {
    expect(controls("admin", "u3")).toEqual({ roles: ["mona", "max"], removes: ["max"] });
  });

  it("gives an owner all rows and a member none", () => {
    expect(controls("owner", "u1")).toEqual({
      roles: ["olive", "otto", "mona", "max"],
      removes: ["otto", "mona", "max"],
    });
    expect(controls("member", "u4")).toEqual({ roles: [], removes: [] });
  });
});
