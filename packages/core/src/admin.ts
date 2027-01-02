import {
  and,
  eq,
  inArray,
  invitation,
  member,
  organization,
  receipts,
  sql,
  user,
} from "@receipt-ocr/db";
import { Effect } from "effect";
import { insertAudit, transact, type AuditActor, type Tx } from "./audit";
import { chargingWorkspacesOf, hasChargingSubscription } from "./billing/service";
import { MAX_BULK_DELETE } from "./bulk-limits";
import { Conflict, NotFound } from "./errors";
import { clearGroupCreator } from "./groups";
import {
  deleteLockedReceipts,
  deleteOriginalBatchOfUser,
  deleteOriginalsOfUser,
  enqueueFileDeletes,
  takeOriginals,
} from "./originals";
import type { PlanId } from "./plans";
import { Db } from "./services";
import { deleteSupportMessagesFrom } from "./support";

/**
 * Admin writes. Each one makes its change and writes its audit row in the
 * same transaction, so a change is never committed without its audit entry.
 * Reads for the admin pages live in `admin-queries.ts`.
 */

export const WORKSPACE_ROLES = ["owner", "admin", "member"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

/**
 * Locks these workspaces' organization rows (by id), then their member rows (by id), until
 * commit. Every owner or solo check that gates a destructive change goes through here, so the
 * lock order is always organization then member. An invitation accept inserts a member row, whose
 * foreign key check waits on the organization lock: it lands before this runs (and is read) or
 * after the transaction ends. Holding the organization row also holds back receipt inserts for
 * the transaction's length, which is a few statements.
 */
const lockMembers = async (tx: Tx, organizationIds: string[]) => {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(inArray(organization.id, organizationIds))
    .orderBy(organization.id)
    .for("update");
  return tx
    .select({
      id: member.id,
      organizationId: member.organizationId,
      userId: member.userId,
      role: member.role,
    })
    .from(member)
    .where(inArray(member.organizationId, organizationIds))
    .orderBy(member.id)
    .for("update");
};

/**
 * Queues `storage.delete` jobs in `tx` for the workspaces' stored files, so the files go if and
 * only if the row delete in the same transaction commits. Returns how many files were queued.
 */
const queueFileDeletes = async (tx: Tx, organizationIds: string[]) => {
  // Holds back new receipts until commit (their foreign key check waits), so no file is missed.
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(inArray(organization.id, organizationIds))
    .orderBy(organization.id)
    .for("update");
  let files = 0;
  for (const organizationId of organizationIds) {
    const rows = await tx
      .select({ id: receipts.id, key: receipts.imageObjectKey })
      .from(receipts)
      .where(eq(receipts.organizationId, organizationId))
      .orderBy(receipts.id)
      .for("update");
    const originals = await takeOriginals(
      tx,
      rows.map((row) => row.id),
    );
    const keys = [...rows, ...originals].flatMap((row) => (row.key ? [row.key] : []));
    await enqueueFileDeletes(tx, keys, organizationId);
    files += keys.length;
  }
  return files;
};

/**
 * Deletes a workspace's receipts in transactions of up to MAX_BULK_DELETE, each queueing its
 * files' `storage.delete` job, until none are left. A full workspace cascades through every
 * receipt's items and group links, too much for one statement under the 10 s statement timeout;
 * the organization delete that follows then cascades only small tables. Uploads that land
 * between batches are caught by that final transaction. Returns how many receipts went and how many
 * files were queued.
 */
const deleteReceiptsInBatches = (organizationIds: string[]) =>
  Effect.gen(function* () {
    let receiptCount = 0;
    let files = 0;
    for (const organizationId of organizationIds) {
      for (;;) {
        const deleted = yield* transact(async (tx) => {
          const locked = await tx
            .select({ id: receipts.id })
            .from(receipts)
            .where(eq(receipts.organizationId, organizationId))
            .orderBy(receipts.id)
            .limit(MAX_BULK_DELETE)
            .for("update");
          const { ids, keys } = await deleteLockedReceipts(
            tx,
            locked.map((row) => row.id),
          );
          await enqueueFileDeletes(tx, keys, organizationId);
          return { rows: ids.length, files: keys.length };
        });
        receiptCount += deleted.rows;
        files += deleted.files;
        if (deleted.rows < MAX_BULK_DELETE) break;
      }
    }
    return { receipts: receiptCount, files };
  });

/**
 * Opens the batch phase in the checking transaction. The solo decision it follows was made under
 * `lockMembers` (organization rows, then member rows) in this same transaction, so no member can
 * have joined between that check and now. This deletes the pending invitations, so none can be
 * accepted mid-batch; the lock is taken again here for `deleteWorkspace`, which has no member check.
 * With `audit`, a `<action>_started` row records what the batches will delete, so receipts are
 * never deleted unaudited even if the final transaction refuses or never runs.
 */
const startDeletion = async (
  tx: Tx,
  organizationIds: string[],
  audit: AuditActor | undefined,
  entry: {
    action: "user.delete" | "workspace.delete";
    targetType: "user" | "workspace";
    targetId: string;
    targetLabel: string;
  },
) => {
  if (organizationIds.length === 0) return;
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(inArray(organization.id, organizationIds))
    .orderBy(organization.id)
    .for("update");
  await tx.delete(invitation).where(inArray(invitation.organizationId, organizationIds));
  if (!audit) return;
  const [counts] = await tx
    .select({
      receipts: sql<number>`count(*)::int`,
      files: sql<number>`count(${receipts.imageObjectKey})::int`,
    })
    .from(receipts)
    .where(inArray(receipts.organizationId, organizationIds));
  await insertAudit(tx, {
    ...audit,
    ...entry,
    action: `${entry.action}_started`,
    metadata: {
      workspaces: organizationIds.length,
      receipts: counts?.receipts ?? 0,
      files: counts?.files ?? 0,
    },
  });
};

/** The workspace name and member email an audit row is labelled with. */
const labels = async (tx: Tx, organizationId: string, userId: string) => {
  const [row] = await tx
    .select({ workspace: organization.name, email: user.email })
    .from(organization)
    .leftJoin(user, eq(user.id, userId))
    .where(eq(organization.id, organizationId))
    .limit(1);
  return { workspace: row?.workspace ?? organizationId, email: row?.email ?? userId };
};

/** The workspace, or a refusal: gone, or a subscription that can still charge. */
const deletableWorkspace = async (tx: Tx, organizationId: string, lock: boolean) => {
  const query = tx
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, organizationId));
  const [org] = lock ? await query.for("update") : await query;
  if (!org) throw new NotFound({ message: "That workspace no longer exists." });
  if (await hasChargingSubscription(tx, organizationId)) throw subscriptionConflict([org.name]);
  return org;
};

/**
 * Deletes a workspace: its receipts in batches first (once the checks pass), then the workspace
 * (members, invitations and what is left cascade) with its remaining files' deletion queued in
 * the same transaction. With `audit`, a `workspace.delete_started` row commits with the checks
 * and the `workspace.delete` row with the delete; its `files` counts this run's files only.
 * The returned `receipts` leaves out any that arrived during the delete.
 */
export const deleteWorkspace = (organizationId: string, audit?: AuditActor) =>
  Effect.gen(function* () {
    yield* transact(async (tx) => {
      const org = await deletableWorkspace(tx, organizationId, true);
      await startDeletion(tx, [organizationId], audit, {
        action: "workspace.delete",
        targetType: "workspace",
        targetId: organizationId,
        targetLabel: org.name,
      });
    });
    const batched = yield* deleteReceiptsInBatches([organizationId]);
    return yield* transact(async (tx) => {
      const org = await deletableWorkspace(tx, organizationId, true);
      const files = batched.files + (await queueFileDeletes(tx, [organizationId]));
      await tx.delete(organization).where(eq(organization.id, organizationId));
      if (audit) {
        await insertAudit(tx, {
          ...audit,
          action: "workspace.delete",
          targetType: "workspace",
          targetId: organizationId,
          targetLabel: org.name,
          metadata: { files },
        });
      }
      return { receipts: batched.receipts, files };
    });
  });

/**
 * Clears the way for deleting a user. Workspaces where they are the only
 * member go with them. A workspace they own that has other members and no
 * other owner blocks the deletion: those members would lose their owner.
 * Receipts they uploaded to other workspaces stay (`user_id` is set to null), without their originals.
 * With `audit`, the `user.delete` row commits with the workspace deletions.
 */
type MemberRow = { organizationId: string; userId: string; role: string };

/**
 * A user's workspaces split for account deletion: `solo` ones only they belong to (deleted with
 * the account) and `blocked` shared ones where they are the only owner (deletion is refused).
 */
function splitForDeletion(userId: string, organizationIds: string[], rows: MemberRow[]) {
  const solo: string[] = [];
  const blocked: string[] = [];
  for (const organizationId of organizationIds) {
    const inOrg = rows.filter((r) => r.organizationId === organizationId);
    const others = inOrg.filter((r) => r.userId !== userId);
    const owner = inOrg.some((r) => r.userId === userId && r.role === "owner");
    if (others.length === 0) solo.push(organizationId);
    else if (owner && !others.some((r) => r.role === "owner")) blocked.push(organizationId);
  }
  return { solo, blocked };
}

/** Why an account can't be deleted yet, by workspace. */
export type DeletionBlockers = {
  /** Shared workspaces where the user is the only owner. */
  soleOwner: { id: string; name: string }[];
  /** Workspaces with a subscription that can still charge (`chargingWorkspacesOf`). */
  subscribed: { id: string; name: string }[];
};

/**
 * What would refuse this user's account deletion, by workspace name. A read without locks, so
 * Settings can explain before a deletion link is sent; `prepareUserDeletion` re-checks under lock.
 */
export const workspacesBlockingDeletion = (userId: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db): Promise<DeletionBlockers> => {
      const mine = await db
        .select({ organizationId: member.organizationId })
        .from(member)
        .where(eq(member.userId, userId));
      const organizationIds = [...new Set(mine.map((m) => m.organizationId))];
      const subscribed = await chargingWorkspacesOf(db, userId);
      if (organizationIds.length === 0) return { soleOwner: [], subscribed };
      const rows = await db
        .select({ organizationId: member.organizationId, userId: member.userId, role: member.role })
        .from(member)
        .where(inArray(member.organizationId, organizationIds));
      const { blocked } = splitForDeletion(userId, organizationIds, rows);
      const soleOwner =
        blocked.length === 0
          ? []
          : await db
              .select({ id: organization.id, name: organization.name })
              .from(organization)
              .where(inArray(organization.id, blocked))
              .orderBy(organization.name);
      return { soleOwner, subscribed };
    }),
  );

/** The admin-facing refusal while a subscription would be orphaned. */
const subscriptionConflict = (names: string[]) =>
  new Conflict({
    message: `${names.join(", ")} ${names.length === 1 ? "has" : "have"} a Pro subscription that can still charge. Cancel it in Paddle first.`,
  });

/**
 * The user's solo workspaces, after the checks that refuse the deletion, under the member locks.
 * `decided` are the workspaces the first check found solo: their receipts are already deleted, so
 * the final transaction deletes them even if someone joined during the batches (which a pending
 * invitation can no longer cause, see `startDeletion`), rather than leave an emptied workspace.
 */
const soloWorkspacesToDelete = async (tx: Tx, userId: string, decided: string[] = []) => {
  const mine = await tx
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId));
  const organizationIds = [...new Set(mine.map((m) => m.organizationId))];
  const rows = organizationIds.length > 0 ? await lockMembers(tx, organizationIds) : [];

  const split = splitForDeletion(
    userId,
    organizationIds.filter((id) => !decided.includes(id)),
    rows,
  );
  const blocked = split.blocked;
  const stillThere =
    decided.length === 0
      ? []
      : await tx
          .select({ id: organization.id })
          .from(organization)
          .where(inArray(organization.id, decided));
  const solo = [...new Set([...split.solo, ...stillThere.map((row) => row.id)])];
  if (blocked.length > 0) {
    const names = await tx
      .select({ name: organization.name })
      .from(organization)
      .where(inArray(organization.id, blocked));
    throw new Conflict({
      message: `This user owns ${names.map((n) => n.name).join(", ")}, which has other members. Make one of them an owner first.`,
    });
  }
  const subscribed = await chargingWorkspacesOf(tx, userId);
  if (subscribed.length > 0) throw subscriptionConflict(subscribed.map((w) => w.name));
  return solo;
};

/**
 * The checks run once before the solo workspaces' receipts are deleted in batches, and again
 * under lock in the transaction that deletes the workspaces. The returned `receipts` leaves out any
 * that arrived during the delete. In shared workspaces the user ends as a plain member, so if Better
 * Auth then fails to delete them, trying again still works.
 */
export const prepareUserDeletion = (userId: string, audit?: AuditActor) =>
  Effect.gen(function* () {
    const checked = yield* transact(async (tx) => {
      const solo = await soloWorkspacesToDelete(tx, userId);
      const [target] = await tx
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);
      await startDeletion(tx, solo, audit, {
        action: "user.delete",
        targetType: "user",
        targetId: userId,
        targetLabel: target?.email ?? userId,
      });
      return solo;
    });
    const deleted = yield* deleteReceiptsInBatches(checked);
    const batched = {
      receipts: deleted.receipts,
      files: deleted.files + (yield* deleteOriginalsOfUser(userId)),
    };
    return yield* finishUserDeletion(userId, checked, batched, audit);
  });

const finishUserDeletion = (
  userId: string,
  decided: string[],
  batched: { receipts: number; files: number },
  audit?: AuditActor,
) =>
  transact(async (tx) => {
    const solo = await soloWorkspacesToDelete(tx, userId, decided);
    const files =
      batched.files +
      (solo.length > 0 ? await queueFileDeletes(tx, solo) : 0) +
      // Again, for one that arrived since the batches: once the user is gone, nothing links it to them.
      (await deleteOriginalBatchOfUser(tx, userId));
    if (solo.length > 0) await tx.delete(organization).where(inArray(organization.id, solo));
    // As `giveUpOwnership`: Better Auth deletes the user next, and their memberships with it.
    await tx
      .update(member)
      .set({ role: "member" })
      .where(and(eq(member.userId, userId), eq(member.role, "owner")));
    const [target] = await tx
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    // Rows with this user_id go with the user (cascade); these are the ones sent signed out.
    if (target) await deleteSupportMessagesFrom(tx, { userId, email: target.email });
    if (audit) {
      await insertAudit(tx, {
        ...audit,
        action: "user.delete",
        targetType: "user",
        targetId: userId,
        targetLabel: target?.email ?? userId,
        metadata: { workspacesDeleted: solo.length, files },
      });
    }
    return { workspacesDeleted: solo.length, receipts: batched.receipts, files };
  });

/** A workspace always keeps at least one owner. */
export const setMemberRole = (
  organizationId: string,
  memberId: string,
  role: WorkspaceRole,
  audit: AuditActor,
) =>
  transact(async (tx) => {
    const rows = await lockMembers(tx, [organizationId]);
    const current = rows.find((r) => r.id === memberId);
    if (!current) throw new NotFound({ message: "That member is no longer in this workspace." });
    const result = { previous: current.role, userId: current.userId };
    if (current.role === role) return result;
    if (current.role === "owner" && !rows.some((r) => r.id !== memberId && r.role === "owner")) {
      throw new Conflict({
        message: "This is the only owner. Make another member an owner first.",
      });
    }
    await tx.update(member).set({ role }).where(eq(member.id, memberId));
    const names = await labels(tx, organizationId, current.userId);
    await insertAudit(tx, {
      ...audit,
      action: "workspace.member_role",
      targetType: "workspace",
      targetId: organizationId,
      targetLabel: names.workspace,
      metadata: { member: names.email, from: current.role, to: role },
    });
    return result;
  });

/**
 * For an owner about to leave, be removed or change role through Better Auth, which writes that
 * itself afterwards: makes them a plain member first, under the locks the admin changes use.
 * Returns false, changing nothing, when nobody else owns the workspace. Anyone who isn't an owner
 * is left alone.
 */
export const giveUpOwnership = (organizationId: string, userId: string) =>
  transact(async (tx) => {
    const ownership = and(
      eq(member.organizationId, organizationId),
      eq(member.userId, userId),
      eq(member.role, "owner"),
    );
    // Before the lock, so a request about someone who owns nothing here never holds up the workspace.
    const [owner] = await tx.select({ id: member.id }).from(member).where(ownership).limit(1);
    if (!owner) return true;
    const rows = await lockMembers(tx, [organizationId]);
    const owners = rows.filter((row) => row.role === "owner");
    if (!owners.some((row) => row.userId === userId)) return true;
    if (owners.length === 1) return false;
    await tx.update(member).set({ role: "member" }).where(ownership);
    return true;
  });

/** Their receipts stay in the workspace. Sessions pointing at it fall back on the next request. */
export const removeMember = (organizationId: string, memberId: string, audit: AuditActor) =>
  transact(async (tx) => {
    const rows = await lockMembers(tx, [organizationId]);
    const current = rows.find((r) => r.id === memberId);
    if (!current) throw new NotFound({ message: "That member is no longer in this workspace." });
    if (current.role === "owner" && !rows.some((r) => r.id !== memberId && r.role === "owner")) {
      throw new Conflict({
        message:
          "This is the only owner. Make another member an owner first, or delete the workspace.",
      });
    }
    await tx.delete(member).where(eq(member.id, memberId));
    // Their groups stay for the workspace; only the creator link goes.
    await clearGroupCreator(tx, organizationId, current.userId);
    const names = await labels(tx, organizationId, current.userId);
    await insertAudit(tx, {
      ...audit,
      action: "workspace.member_remove",
      targetType: "workspace",
      targetId: organizationId,
      targetLabel: names.workspace,
      metadata: { member: names.email, role: current.role },
    });
    return { role: current.role, userId: current.userId };
  });

export const cancelInvitation = (organizationId: string, invitationId: string, audit: AuditActor) =>
  transact(async (tx) => {
    const [row] = await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(
        and(
          eq(invitation.id, invitationId),
          eq(invitation.organizationId, organizationId),
          eq(invitation.status, "pending"),
        ),
      )
      .returning({ email: invitation.email });
    if (!row) throw new NotFound({ message: "That invitation is no longer pending." });
    const [org] = await tx
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, organizationId))
      .limit(1);
    await insertAudit(tx, {
      ...audit,
      action: "workspace.invitation_cancel",
      targetType: "workspace",
      targetId: organizationId,
      targetLabel: org?.name ?? organizationId,
      metadata: { email: row.email },
    });
    return row;
  });

export const setUserPlan = (userId: string, plan: PlanId, audit: AuditActor) =>
  transact(async (tx) => {
    const [before] = await tx
      .select({ plan: user.plan, email: user.email })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    if (!before) throw new NotFound({ message: "That user no longer exists." });
    if (before.plan === plan) return { previous: before.plan };
    await tx.update(user).set({ plan, updatedAt: new Date() }).where(eq(user.id, userId));
    await insertAudit(tx, {
      ...audit,
      action: "user.plan",
      targetType: "user",
      targetId: userId,
      targetLabel: before.email,
      metadata: { from: before.plan, to: plan },
    });
    return { previous: before.plan };
  });
