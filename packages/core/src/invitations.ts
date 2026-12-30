import { and, eq, inArray, member, sql, user } from "@receipt-ocr/db";
import { Effect } from "effect";
import { activeBan } from "./admin-queries";
import { Db } from "./services";

/**
 * The ids of those of this workspace's invitations whose sender could still send them: a member
 * without an active ban, and an owner where the invitation is for an owner. Better Auth applies the
 * role half when an invitation is sent; accepting one and listing the pending ones ask again here.
 */
export const usableInvitations = (
  organizationId: string,
  invitations: readonly { id: string; inviterId: string; role: string }[],
) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db): Promise<ReadonlySet<string>> => {
      if (invitations.length === 0) return new Set();
      const inviters = await db
        .select({ userId: member.userId, role: member.role })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(
          and(
            eq(member.organizationId, organizationId),
            inArray(member.userId, [...new Set(invitations.map((i) => i.inviterId))]),
            sql`${activeBan} is not true`,
          ),
        );
      const roles = new Map(inviters.map((i) => [i.userId, i.role]));
      const canSend = ({ inviterId, role }: { inviterId: string; role: string }) => {
        const inviterRole = roles.get(inviterId);
        return inviterRole === "owner" || (inviterRole === "admin" && role !== "owner");
      };
      return new Set(invitations.filter(canSend).map((i) => i.id));
    }),
  );
