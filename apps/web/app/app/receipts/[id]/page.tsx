import { ReceiptGroups } from "@/components/groups/receipt-groups"; // groups
import { receiptTitle } from "@/components/receipt-list";
import { ReceiptResult } from "@/components/receipt-result";
import { getReceiptGroups, getWorkspaceGroups } from "@/lib/groups"; // groups
import { canEditReceipt } from "@/lib/receipt-permissions";
import { getReceiptForWorkspace } from "@/lib/receipts";
import { requireActiveScope, requireSession } from "@/lib/session";
import { viewerTimeZone } from "@/lib/spend";
import { TIME_ZONE_COOKIE } from "@/lib/time-zone-cookie";
import { isSharedWorkspace } from "@/lib/workspaces";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { logPageRender } from "@/lib/page-event";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const receipt = await getReceiptForWorkspace((await params).id);
  return { title: receipt ? receiptTitle(receipt).text : "Receipt not found" };
}

export default async function ReceiptPage({ params }: Props) {
  logPageRender("/app/receipts/[id]");
  const { id } = await params;
  // groups: chips and "Add to group" under the title.
  const [receipt, scope, session, groups, inGroups, jar, shared] = await Promise.all([
    getReceiptForWorkspace(id),
    requireActiveScope(),
    requireSession(),
    getWorkspaceGroups(),
    getReceiptGroups(id),
    cookies(),
    requireActiveScope().then((scope) => isSharedWorkspace(scope.organizationId)),
  ]);
  if (!receipt) notFound();
  return (
    <ReceiptResult
      canEdit={canEditReceipt(scope, receipt)}
      groups={<ReceiptGroups groups={groups} inGroups={inGroups} receiptId={receipt.id} />}
      receipt={receipt}
      shared={shared}
      timeZone={viewerTimeZone(jar.get(TIME_ZONE_COOKIE)?.value)}
      viewerName={session.user.name}
    />
  );
}
