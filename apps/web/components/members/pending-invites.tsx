"use client";

import { settle } from "@/lib/api-request";
import { Button } from "@receipt-ocr/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@receipt-ocr/ui/components/card";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { notify } from "@receipt-ocr/ui/components/toast";
import { authClient } from "@/lib/auth-client";
import { formatDate } from "@/lib/format";
import { inviteUrl, useCopyLink } from "./role-select";
import { roleLabel, type WorkspaceInvitation } from "./roles";

export function PendingInvites({ invitations }: { invitations: WorkspaceInvitation[] }) {
  const router = useRouter();
  const { copiedKey, copy } = useCopyLink();
  const [cancelling, setCancelling] = useState<WorkspaceInvitation | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function cancelInvite(invitation: WorkspaceInvitation): Promise<string | void> {
    const { error } = await settle(
      authClient.organization.cancelInvitation({ invitationId: invitation.id }),
    );
    if (error) return error.message ?? "Couldn't cancel the invite. Try again.";
    // The row goes away and focus with it, so say what happened.
    notify.success(`Cancelled the invite for ${invitation.email}`);
    router.refresh();
  }

  if (invitations.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pending invites</CardTitle>
        <CardDescription>Invites expire 7 days after they&apos;re sent.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y divide-border border-t border-border">
          {invitations.map((inv) => {
            const expires = formatDate(inv.expiresAt);
            return (
              <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5" key={inv.id}>
                <div className={cn("min-w-48 flex-1", inv.usable ? null : "max-sm:basis-full")}>
                  <p className="truncate text-sm font-medium">{inv.email}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {roleLabel(inv.role)}
                    {expires && inv.usable ? ` · Expires ${expires}` : null}
                  </p>
                  {inv.usable ? null : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      This invite no longer works because the person who sent it has left or has a
                      different role. Send a new one to replace it.
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {inv.usable ? (
                    <Button
                      onClick={() => copy(inv.id, inviteUrl(inv.id))}
                      size="sm"
                      variant="outline"
                    >
                      {copiedKey === inv.id ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                      <span aria-live="polite">
                        {copiedKey === inv.id ? "Copied" : "Copy link"}
                      </span>
                    </Button>
                  ) : null}
                  <Button
                    onClick={() => {
                      setCancelling(inv);
                      setConfirmOpen(true);
                    }}
                    size="sm"
                    variant={inv.usable ? "ghost" : "outline"}
                  >
                    Cancel invite
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
      {cancelling ? (
        <ConfirmDialog
          cancelLabel="Keep invite"
          confirmLabel="Cancel invite"
          description="Their invite link stops working. You can invite them again later."
          destructive
          onConfirm={() => cancelInvite(cancelling)}
          onOpenChange={setConfirmOpen}
          open={confirmOpen}
          title={`Cancel the invite for ${cancelling.email}?`}
        />
      ) : null}
    </Card>
  );
}
