import type { WorkspaceBilling } from "@receipt-ocr/core";
import { describe, expect, it, vi } from "vitest";
import {
  deleteConsequences,
  landedLine,
  leaveBlockers,
  leaveConsequences,
  nextWorkspaceLine,
  type WorkspaceSubscription,
} from "@/lib/workspace-exit";
import { exitSubscription } from "@/lib/workspace-exit-data";

vi.mock("@/lib/billing", () => ({ getWorkspaceBilling: vi.fn() }));
vi.mock("@/lib/runtime", () => ({ runtime: {} }));
vi.mock("@/lib/workspaces", () => ({ listWorkspaces: vi.fn() }));

const none: WorkspaceSubscription = { payer: null, paidUntil: null };
const mine: WorkspaceSubscription = { payer: { kind: "you" }, paidUntil: null };

describe("leaveBlockers", () => {
  it("stops the only owner and the payer, and says both when both apply", () => {
    const owner = { role: "owner", owners: 1 } as const;
    expect(leaveBlockers({ ...owner, subscription: none })).toEqual(["only-owner"]);
    expect(leaveBlockers({ ...owner, owners: 2, subscription: mine })).toEqual(["you-pay"]);
    expect(leaveBlockers({ ...owner, subscription: mine })).toEqual(["only-owner", "you-pay"]);
  });

  it("lets everyone else go, whoever pays", () => {
    const subscription: WorkspaceSubscription = {
      payer: { kind: "other", email: "pat@example.com" },
      paidUntil: null,
    };
    for (const role of ["admin", "member"] as const) {
      expect(leaveBlockers({ role, owners: 1, subscription })).toEqual([]);
    }
    expect(leaveBlockers({ role: "owner", owners: 2, subscription })).toEqual([]);
  });
});

describe("exitSubscription", () => {
  const billing = (over: Partial<WorkspaceBilling> = {}): WorkspaceBilling => ({
    status: "active",
    interval: "month",
    currentPeriodEnd: new Date("2027-01-31T00:00:00Z"),
    cancelAtPeriodEnd: false,
    graceEndsAt: null,
    entitled: true,
    endedAt: null,
    revoked: false,
    buyer: { id: "u1", email: "pat@example.com" },
    checkoutBlocked: true,
    ...over,
  });

  it("names who has to cancel while it can still charge", () => {
    expect(exitSubscription(null, "u1")).toEqual(none);
    expect(exitSubscription(billing(), "u1")).toEqual(mine);
    expect(exitSubscription(billing(), "u2").payer).toEqual({
      kind: "other",
      email: "pat@example.com",
    });
    expect(exitSubscription(billing({ buyer: null }), "u1").payer).toEqual({ kind: "gone" });
    // Pro is off, but the payment may still go through.
    const late = billing({ status: "past_due", entitled: false });
    expect(exitSubscription(late, "u1")).toEqual(mine);
  });

  it("says what is still paid for once a cancel is scheduled, and nothing once it has ended", () => {
    expect(exitSubscription(billing({ cancelAtPeriodEnd: true }), "u1")).toEqual({
      payer: null,
      paidUntil: "31 Jan 2027",
    });
    const ended = billing({ status: "canceled", entitled: false });
    expect(exitSubscription(ended, "u1")).toEqual(none);
  });
});

describe("wording", () => {
  it("says where you go next", () => {
    expect(nextWorkspaceLine("Home")).toBe("You'll go to Home next.");
    expect(nextWorkspaceLine(null)).toMatch(/only workspace, so we'll make you a new, empty one/);
    expect(landedLine("Home")).toBe("You're now in Home.");
    expect(landedLine(null)).toBe("We made you a new, empty workspace.");
  });

  it("mentions sent invites only when some are waiting", () => {
    expect(leaveConsequences(true)).toMatch(/Invites you sent that are still waiting stop working/);
    expect(leaveConsequences(false)).not.toMatch(/Invites/);
  });

  it("counts receipts and people, leaving out what there is none of", () => {
    expect(deleteConsequences({ receipts: 0, others: 0, free: false })).toBe(
      "You can't undo this.",
    );
    expect(deleteConsequences({ receipts: 1, others: 1, free: false })).toBe(
      "This deletes 1 receipt with its photo. 1 other person loses access now, and we don't email them, so tell them first. You can't undo this.",
    );
    expect(deleteConsequences({ receipts: 1234, others: 3, free: true })).toBe(
      "This deletes 1,234 receipts with their photos. 3 other people lose access now, and we don't email them, so tell them first. You can't undo this. Free scans already used this month still count.",
    );
  });
});
