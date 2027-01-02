"use client";

import { Alert } from "@receipt-ocr/ui/components/alert";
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
import { LogOut } from "lucide-react";
import { useState } from "react";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";
import {
  landedLine,
  leaveConsequences,
  nextWorkspaceLine,
  type LeaveBlocker,
} from "@/lib/workspace-exit";
import { PlanAndBillingLink } from "./plan-and-billing-link";
import { useGoHome } from "./use-go-home";

const ONLY_OWNER = new Set([
  "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
  "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
]);

export function LeaveWorkspaceCard({
  organizationId,
  name,
  next,
  blockers,
  invitesWaiting,
}: {
  organizationId: string;
  name: string;
  /** The workspace that opens afterwards, or null when this is the only one. */
  next: string | null;
  blockers: LeaveBlocker[];
  /** The viewer sent invites that someone could still accept. */
  invitesWaiting: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { focusRef, goHome } = useGoHome();
  const onlyOwner = blockers.includes("only-owner");
  const youPay = blockers.includes("you-pay");

  async function leave(): Promise<string | void> {
    const { error } = await settle(authClient.organization.leave({ organizationId }));
    if (error?.code === "MEMBER_NOT_FOUND") {
      notify.info(`You're no longer in ${name}`);
    } else if (error?.code && ONLY_OWNER.has(error.code)) {
      // The other owner left or changed role while this page was open.
      return "You're the only owner now. Make someone else an owner first.";
    } else if (error) {
      return authErrorMessage(error);
    } else {
      notify.success(`You left ${name}`, { description: landedLine(next) });
    }
    goHome();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave workspace</CardTitle>
        <CardDescription>
          You lose access to its receipts. The ones you added stay, with your name on them.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {onlyOwner || youPay ? (
          <Alert variant="warning">
            <p>
              {onlyOwner && youPay ? (
                <>
                  Before you can leave: make someone else an owner under Members above, and cancel
                  Pro in <PlanAndBillingLink />.
                </>
              ) : onlyOwner ? (
                <>
                  You&apos;re the only owner. Make someone else an owner under Members above, then
                  come back here.
                </>
              ) : (
                <>
                  You pay for Pro on this workspace. Cancel it in <PlanAndBillingLink />, then come
                  back here.
                </>
              )}
            </p>
          </Alert>
        ) : null}
        {blockers.length === 0 ? (
          <div>
            <Button onClick={() => setOpen(true)} variant="outline">
              <LogOut aria-hidden="true" />
              Leave workspace
            </Button>
          </div>
        ) : null}
      </CardContent>
      <ConfirmDialog
        cancelLabel="Stay"
        confirmLabel="Leave workspace"
        description={
          <>
            {leaveConsequences(invitesWaiting)}
            <span className="mt-2 block">{nextWorkspaceLine(next)}</span>
          </>
        }
        destructive
        focusAfterConfirm={focusRef}
        onConfirm={leave}
        onOpenChange={setOpen}
        open={open}
        title={`Leave ${name}?`}
      />
    </Card>
  );
}
