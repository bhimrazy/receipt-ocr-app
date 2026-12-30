import { and, eq, gt, isNull, ne, session, sql, user } from "@receipt-ocr/db";
import { Effect } from "effect";
import { Db } from "./services";

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Accounts at most 30 days old with a live session from `ip`, the new one included: it counts as
 * one whether or not its own session exists yet. `ip` is in the form Better Auth stores.
 */
export const countNetworkAccounts = (input: { ip: string; userId: string }) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ others: sql<number>`count(distinct ${session.userId})::int` })
        .from(session)
        .innerJoin(user, eq(user.id, session.userId))
        .where(
          and(
            eq(session.ipAddress, input.ip),
            // An admin's own network, not the customer's.
            isNull(session.impersonatedBy),
            ne(session.userId, input.userId),
            gt(user.createdAt, new Date(Date.now() - WINDOW_MS)),
          ),
        );
      return (row?.others ?? 0) + 1;
    }),
  );
