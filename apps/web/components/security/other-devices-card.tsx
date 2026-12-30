"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { Card, CardContent } from "@receipt-ocr/ui/components/card";
import { ConfirmDialog } from "@receipt-ocr/ui/components/confirm-dialog";
import { notify } from "@receipt-ocr/ui/components/toast";
import { useState } from "react";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

/** The message to show in the dialog, if it failed. */
async function signOutOthers(): Promise<string | void> {
  const { error } = await settle(authClient.revokeOtherSessions());
  if (error) {
    // Sessions end one by one, so some may be gone already. Trying again is safe.
    return error.status >= 500
      ? "Couldn't sign out every other device. Try again."
      : authErrorMessage(error);
  }
  notify.success("Signed out other devices", {
    description: "Only this browser is signed in now.",
  });
}

/** Settings → Security: ends every session but this one. */
export function OtherDevicesCard({
  hasPassword,
  twoFactorEnabled,
  readOnly = false,
}: {
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  /** Impersonation: the endpoint refuses that session. */
  readOnly?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);

  if (readOnly) {
    return (
      <Card>
        <CardContent className="pt-5">
          <p className="text-sm">Only the account holder can sign out their other devices.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-5">
        <p className="text-sm">
          Use this if you lost a device or are still signed in on one you no longer use.
          {hasPassword ? " If someone else may know your password, change it too." : null}
        </p>
        <div>
          <Button onClick={() => setConfirming(true)} type="button" variant="outline">
            Sign out other devices
          </Button>
        </div>
      </CardContent>
      <ConfirmDialog
        confirmLabel="Sign out other devices"
        description={
          <>
            You&apos;ll stay signed in here and can sign in again on the others. Anything unsaved or
            still uploading on them may be lost.
            {/* Only password sign-ins ask for the code. */}
            {hasPassword && twoFactorEnabled
              ? " Every device, this one included, asks for a two-step code the next time you sign in with your password."
              : null}
          </>
        }
        destructive
        onConfirm={signOutOthers}
        onOpenChange={setConfirming}
        open={confirming}
        title="Sign out other devices?"
      />
    </Card>
  );
}
