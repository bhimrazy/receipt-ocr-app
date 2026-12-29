/**
 * Mirrors the server rule: workspace owners and admins may change or retry any receipt, members only the
 * ones they uploaded (none whose uploader was deleted). Used to hide controls; the API enforces
 * it either way.
 */
export function canEditReceipt(
  scope: { userId: string; role: string },
  receipt: { userId: string | null },
): boolean {
  // Better Auth allows several comma-separated roles on one membership.
  const roles = scope.role.split(",").map((role) => role.trim());
  if (roles.includes("owner") || roles.includes("admin")) return true;
  return receipt.userId === scope.userId;
}

/** For someone `canEditReceipt` refuses: who can do it instead. The uploader is null once their account is deleted. */
export const onlyTheyCan = (uploader: { name: string } | null | undefined, action: string) =>
  uploader
    ? `Only ${uploader.name}, or a workspace owner or admin, can ${action}.`
    : `Only a workspace owner or admin can ${action}.`;
