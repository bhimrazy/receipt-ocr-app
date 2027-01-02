import type { Role } from "@/components/members/roles";

/** Wording and states for leaving or deleting a workspace. Client-safe: no server imports. */

export type WorkspaceSubscription = {
  /** Who pays for Pro while it can still charge: nobody can delete the workspace until they cancel. */
  payer: { kind: "you" } | { kind: "other"; email: string } | { kind: "gone" } | null;
  /** Cancelled, with Pro paid for until this date. */
  paidUntil: string | null;
};

export type LeaveBlocker = "only-owner" | "you-pay";

/** Why leaving would be refused; empty when it would work. */
export function leaveBlockers({
  role,
  owners,
  subscription,
}: {
  role: Role;
  owners: number;
  subscription: WorkspaceSubscription;
}): LeaveBlocker[] {
  const blockers: LeaveBlocker[] = [];
  if (role === "owner" && owners <= 1) blockers.push("only-owner");
  if (subscription.payer?.kind === "you") blockers.push("you-pay");
  return blockers;
}

/** `next`: the workspace that opens afterwards, or null when this is the only one. */
export const nextWorkspaceLine = (next: string | null) =>
  next
    ? `You'll go to ${next} next.`
    : "This is your only workspace, so we'll make you a new, empty one.";

export const landedLine = (next: string | null) =>
  next ? `You're now in ${next}.` : "We made you a new, empty workspace.";

export const leaveConsequences = (invitesWaiting: boolean) =>
  `You lose access now. To come back, you'll need a new invite.${
    invitesWaiting ? " Invites you sent that are still waiting stop working." : ""
  }`;

/** What the delete dialog says, a paragraph each, the most important first. */
export function deleteConsequences({
  receipts,
  others,
  next,
  free,
  paidUntil,
}: {
  receipts: number;
  /** Members besides the viewer. */
  others: number;
  /** As in `nextWorkspaceLine`. */
  next: string | null;
  /** On Free, scans are counted per owner, so deleting a workspace doesn't give them back. */
  free: boolean;
  paidUntil: WorkspaceSubscription["paidUntil"];
}): string[] {
  const deleted =
    receipts === 0
      ? "the workspace"
      : receipts === 1
        ? "1 receipt and its photo"
        : `${receipts.toLocaleString("en")} receipts and their photos`;
  const lines = [`This deletes ${deleted}. You can't undo this.`];
  if (others > 0) {
    const people = others === 1 ? "1 other person" : `${others} other people`;
    lines.push(`${people} will lose access. We don't email them, so tell them first.`);
  }
  if (paidUntil) lines.push(`Pro is paid until ${paidUntil}. It ends now.`);
  const scans = free ? " Free scans you used this month still count." : "";
  lines.push(`${nextWorkspaceLine(next)}${scans}`);
  return lines;
}
