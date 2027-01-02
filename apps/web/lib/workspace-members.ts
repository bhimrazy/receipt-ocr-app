import "server-only";
import { usableInvitations } from "@receipt-ocr/core";
import { toRole } from "@/components/members/roles";
import { auth } from "./auth";
import { runtime } from "./runtime";

/** A workspace's members and pending invites, for its members only: anyone else gets FORBIDDEN. */
export async function loadWorkspaceMembers(
  { organizationId, userId }: { organizationId: string; userId: string },
  headers: Headers,
) {
  const org = await auth.api.getFullOrganization({ headers, query: { organizationId } });
  if (!org) return null;
  const pending = org.invitations.filter((i) => i.status === "pending");
  const usable = await runtime.runPromise(usableInvitations(organizationId, pending));
  return {
    name: org.name,
    members: org.members.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: toRole(m.role),
      name: m.user.name ?? "",
      email: m.user.email,
    })),
    invitations: pending.map((i) => ({
      id: i.id,
      mine: i.inviterId === userId,
      email: i.email,
      role: toRole(i.role),
      expiresAt: i.expiresAt,
      usable: usable.has(i.id),
    })),
  };
}
