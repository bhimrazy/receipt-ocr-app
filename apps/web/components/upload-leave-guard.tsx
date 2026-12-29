"use client";

import { LeaveGuard } from "@/components/leave-guard";

/**
 * The upload queue lives in the panel, so leaving the page drops what hasn't been sent: `dropping` receipts hold links
 * and sign-out. While anything is waiting or uploading, closing or reloading the tab asks too (an unload also aborts
 * the requests in flight, which in-app navigation lets finish). A workspace switch keeps the queue: each file goes to
 * the workspace it was added in.
 */
export function UploadLeaveGuard({
  dropping,
  uploading,
}: {
  dropping: number;
  uploading: boolean;
}) {
  const receipts = `${dropping} ${dropping === 1 ? "receipt" : "receipts"}`;
  return (
    <LeaveGuard
      dialog={(leaving) => {
        const signingOut = leaving === "sign-out";
        return {
          title: signingOut ? `Sign out and drop ${receipts}?` : `Leave and drop ${receipts}?`,
          description: `${dropping === 1 ? "It hasn't" : "They haven't"} been uploaded yet, so ${signingOut ? "signing out" : "leaving this page"} removes ${dropping === 1 ? "it" : "them"} from the list. Uploads already in progress finish.`,
          confirmLabel: signingOut ? "Sign out" : "Leave",
          cancelLabel: "Stay on this page",
        };
      }}
      guardUnload={dropping > 0 || uploading}
      holding={dropping > 0}
      survivesSwitch
    />
  );
}
