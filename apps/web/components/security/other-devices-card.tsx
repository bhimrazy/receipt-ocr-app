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
      ? "Some devices may still be signed in. Try again."
      : authErrorMessage(error);
  }
  notify.success("Signed out other devices");
}

/** Settings → Security: ends every session but this one. */
export function OtherDevicesCard({
  hasPassword,
  hasPasskeys,
  twoFactorEnabled,
  readOnly = false,
}: {
  hasPassword: boolean;
  hasPasskeys: boolean;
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
          {hasPasskeys ? " If the lost device had a passkey, remove it too." : null}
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
            Only this browser stays signed in. Anything unsaved or still uploading on other devices
            may be lost.
            {/* Only password sign-ins ask for the code. */}
            {hasPassword && twoFactorEnabled
              ? " Next time you sign in with your password, even here, you'll need your authenticator app or a backup code."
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
