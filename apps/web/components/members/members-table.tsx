"use client";

import { settle } from "@/lib/api-request";
import { Alert } from "@receipt-ocr/ui/components/alert";
import { Badge } from "@receipt-ocr/ui/components/badge";
import { Button } from "@receipt-ocr/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@receipt-ocr/ui/components/card";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { notify } from "@receipt-ocr/ui/components/toast";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Loader2, Trash2, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { withStepUp } from "@/components/step-up/step-up";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";
import { RoleSelect } from "./role-select";
import { canChangeMember, RANK, roleLabel, type Role, type WorkspaceMember } from "./roles";

type PendingConfirm =
  | { kind: "remove"; member: WorkspaceMember }
  | { kind: "demote-self"; member: WorkspaceMember; role: Role };

export function MembersTable({
  organizationId,
  workspaceName,
  members,
  currentUserId,
  viewerRole,
}: {
  organizationId: string;
  workspaceName: string;
  members: WorkspaceMember[];
  currentUserId: string;
  viewerRole: Role;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const ownerCount = members.filter((m) => m.role === "owner").length;

  function ask(next: PendingConfirm) {
    setConfirm(next);
    setConfirmOpen(true);
  }

  async function changeRole(memberId: string, role: Role): Promise<string | void> {
    setBusyMemberId(memberId);
    setError(null);
    // Making someone an owner hands over the workspace: the server asks for a fresh check.
    const { error: updateError } = await withStepUp(
      () => settle(authClient.organization.updateMemberRole({ memberId, role, organizationId })),
      "workspace.transfer_ownership",
    );
    setBusyMemberId(null);
    if (updateError) return authErrorMessage(updateError);
    router.refresh();
  }

  async function onRoleSelect(m: WorkspaceMember, role: Role) {
    if (role === m.role) return;
    if (m.userId === currentUserId && RANK[role] < RANK[m.role]) {
      ask({ kind: "demote-self", member: m, role });
      return;
    }
    const message = await changeRole(m.id, role);
    if (message) setError(message);
  }

  async function removeMember(member: WorkspaceMember): Promise<string | void> {
    const { error: removeError } = await settle(
      authClient.organization.removeMember({ memberIdOrEmail: member.id, organizationId }),
    );
    if (removeError) return authErrorMessage(removeError);
    // The row goes away and focus with it, so say what happened.
    notify.success(`Removed ${member.email}`);
    router.refresh();
  }

  const confirmProps = (() => {
    if (!confirm) return null;
    if (confirm.kind === "remove") {
      return {
        title: `Remove ${confirm.member.email}?`,
        description: `They lose access to ${workspaceName} and its receipts. You can invite them again later.`,
        confirmLabel: "Remove member",
        cancelLabel: "Keep",
        destructive: true,
        onConfirm: () => removeMember(confirm.member),
      };
    }
    const label = roleLabel(confirm.role);
    return {
      title: `Change your role to ${label}?`,
      description:
        confirm.role === "member"
          ? `You won't be able to rename ${workspaceName}, or invite or remove members. Only an owner or manager can change it back.`
          : `You won't be able to manage owners in ${workspaceName}. Only an owner can change it back.`,
      confirmLabel: `Become ${label.toLowerCase()}`,
      cancelLabel: "Keep my role",
      destructive: true,
      onConfirm: () => changeRole(confirm.member.id, confirm.role),
    };
  })();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users aria-hidden="true" className="size-5 text-primary" />
          Members
        </CardTitle>
        <CardDescription className="wrap-anywhere">
          People with access to {workspaceName}.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {error ? (
          <Alert className="mx-5 mb-4 w-auto" variant="destructive">
            {error}
          </Alert>
        ) : null}
        <ul className="divide-y divide-border border-t border-border">
          {members.map((m) => {
            const isSelf = m.userId === currentUserId;
            const isLastOwner = m.role === "owner" && ownerCount <= 1;
            const busy = busyMemberId === m.id;
            const editable = canChangeMember(viewerRole, m.role) && !isLastOwner;
            return (
              <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5" key={m.id}>
                <div className="flex min-w-48 flex-1 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-sm font-semibold text-primary"
                  >
                    {(m.name.trim() || m.email || "?").charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {m.name || m.email}
                      {isSelf ? (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          (you)
                        </span>
                      ) : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                  </div>
                </div>
                <div className={cn("flex items-center gap-2", editable && "ml-11 sm:ml-0")}>
                  {busy ? (
                    <Loader2
                      aria-label="Saving"
                      className="size-4 animate-spin motion-reduce:animate-none text-muted-foreground"
                    />
                  ) : null}
                  {editable ? (
                    <RoleSelect
                      ariaLabel={`Role for ${m.email}`}
                      disabled={busy}
                      onChange={(role) => void onRoleSelect(m, role)}
                      value={m.role}
                      viewer={viewerRole}
                    />
                  ) : (
                    <Badge variant={m.role === "owner" ? "default" : "secondary"}>
                      {roleLabel(m.role)}
                    </Badge>
                  )}
                  {editable && !isSelf ? (
                    <Button
                      aria-label={`Remove ${m.email}`}
                      disabled={busy}
                      onClick={() => ask({ kind: "remove", member: m })}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
      {confirmProps ? (
        <ConfirmDialog onOpenChange={setConfirmOpen} open={confirmOpen} {...confirmProps} />
      ) : null}
    </Card>
  );
}
