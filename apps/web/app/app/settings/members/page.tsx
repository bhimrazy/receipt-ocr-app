import type { Metadata } from "next";
import { headers } from "next/headers";
import { DeleteWorkspaceCard } from "@/components/members/delete-workspace-card";
import { InviteForm } from "@/components/members/invite-form";
import { LeaveWorkspaceCard } from "@/components/members/leave-workspace-card";
import { MembersTable } from "@/components/members/members-table";
import { PendingInvites } from "@/components/members/pending-invites";
import { canManageWorkspace, toRole, type Role } from "@/components/members/roles";
import { WorkspaceNameCard } from "@/components/members/workspace-name-card";
import {
  PageHeader,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/page-header";
import { SettingsBreadcrumb } from "@/components/settings-breadcrumb";
import { errorFields, logger } from "@/lib/log";
import { logPageRender } from "@/lib/page-event";
import { getCurrentPlan } from "@/lib/plan-limits";
import { requireActiveScope, type ActiveScope } from "@/lib/session";
import { leaveBlockers } from "@/lib/workspace-exit";
import { loadWorkspaceExit } from "@/lib/workspace-exit-data";
import { loadWorkspaceMembers } from "@/lib/workspace-members";
import { Alert } from "@receipt-ocr/ui/components/alert";

export const metadata: Metadata = { title: "Workspace" };

async function loadWorkspace(scope: ActiveScope) {
  try {
    const [workspace, exit] = await Promise.all([
      loadWorkspaceMembers(scope.organizationId, await headers()),
      loadWorkspaceExit(scope),
    ]);
    return workspace && { ...workspace, ...exit };
  } catch (error) {
    logger.error({ event: "members.load_failed", unit: "log", error: errorFields(error) });
    return null;
  }
}

/** What the viewer's role can't do here, and who can. */
const ROLE_NOTE: Record<Role, string> = {
  owner: "",
  admin: " Only an owner can add, change or remove owners, or delete the workspace.",
  member:
    " Ask an owner or manager to rename it, or to invite or remove people. Only an owner can delete it.",
};

export default async function WorkspacePage() {
  logPageRender("/app/settings/members");
  const scope = await requireActiveScope();
  const [workspace, { plan, policy }] = await Promise.all([loadWorkspace(scope), getCurrentPlan()]);
  const { organizationId, userId } = scope;
  const role = toRole(scope.role);
  const canManage = canManageWorkspace(role);
  const now = new Date();
  const waiting = workspace?.invitations.filter((i) => new Date(i.expiresAt) > now) ?? [];

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader className="mb-8">
        <PageHeaderContent>
          <SettingsBreadcrumb current="Workspace" />
          <PageHeaderTitle>Workspace</PageHeaderTitle>
          <PageHeaderDescription>
            Everyone here shares its receipts.{ROLE_NOTE[role]}
          </PageHeaderDescription>
        </PageHeaderContent>
      </PageHeader>

      {workspace ? (
        // Keyed so form and dialog state reset when the active workspace changes.
        <div className="space-y-5" key={organizationId}>
          {canManage ? (
            <WorkspaceNameCard initialName={workspace.name} organizationId={organizationId} />
          ) : null}
          <MembersTable
            currentUserId={userId}
            members={workspace.members}
            organizationId={organizationId}
            viewerRole={role}
            workspaceName={workspace.name}
          />
          {canManage ? (
            <>
              <InviteForm
                organizationId={organizationId}
                room={{
                  plan,
                  limit: policy.membersPerWorkspace,
                  // Counted like the server check: members plus unexpired pending invitations.
                  used: workspace.members.length + waiting.length,
                  canUpgrade: role === "owner",
                }}
                viewerRole={role}
              />
              <PendingInvites invitations={workspace.invitations} />
            </>
          ) : null}
          {workspace.members.length > 1 ? (
            <LeaveWorkspaceCard
              blockers={leaveBlockers({
                role,
                owners: workspace.members.filter((m) => m.role === "owner").length,
                subscription: workspace.subscription,
              })}
              invitesWaiting={waiting.some((i) => i.usable && i.inviterId === userId)}
              name={workspace.name}
              next={workspace.next}
              organizationId={organizationId}
            />
          ) : null}
          {role === "owner" ? (
            <DeleteWorkspaceCard
              free={plan === "free"}
              name={workspace.name}
              next={workspace.next}
              organizationId={organizationId}
              others={workspace.members.length - 1}
              receipts={workspace.receipts}
              subscription={workspace.subscription}
            />
          ) : null}
        </div>
      ) : (
        <Alert variant="destructive">
          Couldn&apos;t load this workspace. Refresh to try again.
        </Alert>
      )}
    </div>
  );
}
