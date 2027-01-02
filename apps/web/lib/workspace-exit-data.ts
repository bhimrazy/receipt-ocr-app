import "server-only";
import { canStillCharge, countWorkspaceReceipts, type WorkspaceBilling } from "@receipt-ocr/core";
import { getWorkspaceBilling } from "./billing";
import { formatDate } from "./format";
import { runtime } from "./runtime";
import type { ActiveScope } from "./session";
import type { WorkspaceSubscription } from "./workspace-exit";
import { listWorkspaces } from "./workspaces";

/** The server's own rule for refusing a leave or delete, as the page words it. */
export function exitSubscription(
  billing: WorkspaceBilling | null,
  userId: string,
): WorkspaceSubscription {
  if (!billing) return { payer: null, paidUntil: null };
  if (!canStillCharge(billing)) {
    return {
      payer: null,
      paidUntil: billing.entitled ? formatDate(billing.currentPeriodEnd) : null,
    };
  }
  const { buyer } = billing;
  if (!buyer) return { payer: { kind: "gone" }, paidUntil: null };
  return {
    payer: buyer.id === userId ? { kind: "you" } : { kind: "other", email: buyer.email },
    paidUntil: null,
  };
}

/** What the Leave and Delete cards say before anyone confirms. */
export async function loadWorkspaceExit({ organizationId, userId, role }: ActiveScope) {
  const [billing, workspaces, receipts] = await Promise.all([
    getWorkspaceBilling(organizationId),
    listWorkspaces(),
    role === "owner" ? runtime.runPromise(countWorkspaceReceipts(organizationId)) : 0,
  ]);
  return {
    subscription: exitSubscription(billing, userId),
    // The oldest other membership, which `getActiveScope` falls back to.
    next: workspaces.find((w) => w.id !== organizationId)?.name ?? null,
    receipts,
  };
}
