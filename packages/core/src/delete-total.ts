import { appRateLimits, eq, sql } from "@receipt-ocr/db";
import { CONFIRM_DELETES_PER_DAY } from "./bulk-limits";
import type { Tx } from "./audit";

const DAY_MS = 24 * 60 * 60 * 1000;

const keyOf = (userId: string) => `receipt-delete:${userId}`;

/**
 * Adds receipts just deleted in `tx` to the person's total, across all their workspaces. False,
 * adding nothing, when that would pass CONFIRM_DELETES_PER_DAY: the caller rolls back and asks
 * them to confirm it's them. The day starts at the first delete counted and is not a rolling one.
 *
 * Call it last in the transaction. Its row lock makes a person's parallel deletes take turns, so
 * together they can't pass the total, and it is held only until the commit.
 */
export const addToDeleteTotal = async (tx: Tx, userId: string, deleted: number) => {
  if (deleted > CONFIRM_DELETES_PER_DAY) return false;
  const now = Date.now();
  const ended = sql`${appRateLimits.windowStart} <= ${now - DAY_MS}`;
  const added = await tx
    .insert(appRateLimits)
    .values({ key: keyOf(userId), count: deleted, windowStart: now })
    .onConflictDoUpdate({
      target: appRateLimits.key,
      set: {
        count: sql`case when ${ended} then ${deleted} else ${appRateLimits.count} + ${deleted} end`,
        windowStart: sql`case when ${ended} then ${now} else ${appRateLimits.windowStart} end`,
      },
      setWhere: sql`${ended} or ${appRateLimits.count} + ${deleted} <= ${CONFIRM_DELETES_PER_DAY}`,
    })
    .returning({ key: appRateLimits.key });
  return added.length > 0;
};

/** A delete made after a check starts the total again, so the next one isn't asked straight away. */
export const restartDeleteTotal = (tx: Tx, userId: string) =>
  tx.delete(appRateLimits).where(eq(appRateLimits.key, keyOf(userId)));
