import { cache } from "react";
import { authEnv } from "./env";
import { workspaceCapNote } from "./plan-copy";
import { getAccountPlan, getPlanTable } from "./plan-limits";
import { getMemberships, getSession, type Membership } from "./session";

export interface WorkspaceAllowance {
  owned: number;
  limit: number;
  canCreate: boolean;
  /** Why "Create workspace" is missing, for the account's plan. */
  planNote: string;
  /** Free: the cap note links the plans. */
  comparePlans: boolean;
}

/**
 * Counts workspaces the caller owns. Memberships in someone else's workspace
 * do not count against the cap.
 */
export async function getWorkspaceAllowance(): Promise<WorkspaceAllowance> {
  const [session, { plan, policy }, plans] = await Promise.all([
    getSession(),
    getAccountPlan(),
    getPlanTable(),
  ]);
  const limit = policy.workspaces;
  const planNote = workspaceCapNote(plan, limit, plans.pro.workspaces);
  const comparePlans = plan === "free";
  if (!session || !authEnv.databaseUrl) {
    return { owned: 0, limit, canCreate: false, planNote, comparePlans };
  }

  // From the switcher's list (per-request cached), not a query of its own.
  const owned = (await listWorkspaces()).filter((w) => w.role === "owner").length;
  return { owned, limit, canCreate: owned < limit, planNote, comparePlans };
}

export type WorkspaceOption = Pick<Membership, "id" | "name" | "role">;

/** Every workspace the signed-in user belongs to, for the switcher. Deduplicated per request. */
export const listWorkspaces = cache(async (): Promise<WorkspaceOption[]> =>
  (await getMemberships()).map(({ id, name, role }) => ({ id, name, role })),
);

/** Whether a workspace has anyone besides one member (the security nudge targets those). */
export async function isSharedWorkspace(organizationId: string): Promise<boolean> {
  return (await getMemberships()).some((m) => m.id === organizationId && m.shared);
}
