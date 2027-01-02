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
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ContactButton } from "@/components/contact-button";
import { needsStepUp, withStepUp } from "@/components/step-up/step-up";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";
import { deleteConsequences, landedLine, type WorkspaceSubscription } from "@/lib/workspace-exit";
import { PlanAndBillingLink } from "./plan-and-billing-link";
import { useGoHome } from "./use-go-home";

function CancelFirst({ payer }: { payer: NonNullable<WorkspaceSubscription["payer"]> }) {
  return (
    <Alert variant="warning">
      <p className="wrap-anywhere">
        This workspace has a Pro subscription.{" "}
        {payer.kind === "you" ? (
          <>
            Cancel it in <PlanAndBillingLink />, then come back here.
          </>
        ) : payer.kind === "other" ? (
          `Ask ${payer.email}, who subscribed, to cancel it.`
        ) : (
          <>
            <ContactButton
              className="h-auto p-0 align-baseline text-current underline max-md:h-auto max-md:px-0"
              topic="use-case"
              variant="link"
            >
              Write to us
            </ContactButton>{" "}
            to cancel it.
          </>
        )}
      </p>
    </Alert>
  );
}

export function DeleteWorkspaceCard({
  organizationId,
  name,
  next,
  receipts,
  others,
  free,
  subscription,
}: {
  organizationId: string;
  name: string;
  /** The workspace that opens afterwards, or null when this is the only one. */
  next: string | null;
  receipts: number;
  /** Members besides the viewer. */
  others: number;
  free: boolean;
  subscription: WorkspaceSubscription;
}) {
  const [open, setOpen] = useState(false);
  const { focusRef, goHome } = useGoHome();
  const { payer, paidUntil } = subscription;

  async function remove(): Promise<string | void> {
    const result = await withStepUp(
      () => settle(authClient.organization.delete({ organizationId })),
      "workspace.delete",
      `We check it's you before deleting a workspace. ${name} is deleted as soon as you confirm.`,
    );
    if (needsStepUp(result)) return "Nothing was deleted. Confirm it's you to continue.";
    const { error } = result;
    if (error?.code === "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION") {
      notify.info(`You're no longer in ${name}`);
    } else if (error && error.status >= 500) {
      // Receipts go in batches, so a failure can come after some of them.
      return `Couldn't finish deleting ${name}. Some receipts may already be gone. Try again to delete the rest.`;
    } else if (error) {
      return authErrorMessage(error);
    } else {
      notify.success(`Deleted ${name}`, { description: landedLine(next) });
    }
    goHome();
  }

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle>Delete workspace</CardTitle>
        <CardDescription>
          Permanently deletes this workspace for everyone in it, with its receipts, photos and
          groups. You can&apos;t undo this.
          {receipts > 0 ? (
            <>
              {" "}
              You can{" "}
              <Link
                className="rounded-sm text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                href="/app/receipts"
              >
                export a CSV
              </Link>{" "}
              of the receipt details first, but it doesn&apos;t include the photos.
            </>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {payer ? (
          <CancelFirst payer={payer} />
        ) : (
          <>
            {paidUntil ? (
              <p className="text-sm">
                Pro is paid until {paidUntil}. Deleting the workspace ends it now.
              </p>
            ) : null}
            <div>
              <Button onClick={() => setOpen(true)} variant="destructive">
                <Trash2 aria-hidden="true" />
                Delete workspace
              </Button>
            </div>
          </>
        )}
      </CardContent>
      <ConfirmDialog
        cancelLabel="Keep workspace"
        confirmLabel="Delete workspace"
        confirmText={name}
        description={
          <>
            {deleteConsequences({ receipts, others, next, free, paidUntil }).map((line, index) => (
              <span className={cn("block", index === 0 ? "text-foreground" : "mt-2")} key={line}>
                {line}
              </span>
            ))}
          </>
        }
        destructive
        focusAfterConfirm={focusRef}
        onConfirm={remove}
        onOpenChange={setOpen}
        open={open}
        title={`Delete ${name}?`}
      />
    </Card>
  );
}
