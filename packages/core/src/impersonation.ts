import { and, eq, session, sql, user, type SQL } from "@receipt-ocr/db";
import { Effect } from "effect";
import { Db } from "./services";

/**
 * An admin's "sign in as" session (user_id = the customer, impersonated_by = the admin). Better
 * Auth sets its 1-hour expiry once and then slides it like any session unless the browser sends
 * its `dont_remember` cookie, and it ends sessions by user_id only. These keep the lifetime on
 * the server and tie the session to the admin who started it.
 */

export const IMPERSONATION_SECONDS = 60 * 60;

/** The latest an impersonation session may live to, whatever Better Auth's refresh asks for. */
export const impersonationEndsAt = (row: { createdAt: Date; expiresAt: Date }): Date =>
  new Date(
    Math.min(
      new Date(row.createdAt).getTime() + IMPERSONATION_SECONDS * 1000,
      new Date(row.expiresAt).getTime(),
    ),
  );

/** An unbanned user holding the admin role. Roles are comma-separated and may carry spaces. */
const activeAdmin = (id: string): SQL =>
  sql`exists (select 1 from ${user} u where u.id = ${id}
    and 'admin' = any(string_to_array(replace(coalesce(u.role, ''), ' ', ''), ','))
    and not (u.banned is true and (u.ban_expires is null or u.ban_expires > now())))`;

/**
 * Whether an impersonation session may still be used: younger than the cap, and started by
 * someone who is still an unbanned admin. Sessions without an impersonator pass untouched.
 */
export const impersonationAllowed = (
  row: { impersonatedBy?: string | null; createdAt: Date; expiresAt: Date },
  now = new Date(),
) => {
  const adminId = row.impersonatedBy;
  if (!adminId) return Effect.succeed(true);
  if (impersonationEndsAt(row) <= now) return Effect.succeed(false);
  return Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const result = await db.execute<{ ok: boolean }>(sql`select ${activeAdmin(adminId)} as ok`);
      return result.rows[0]?.ok === true;
    }),
  );
};

/** Ends every session `userId` started by impersonating someone. Returns how many ended. */
export const endImpersonationsBy = (userId: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const ended = await db
        .delete(session)
        .where(eq(session.impersonatedBy, userId))
        .returning({ id: session.id });
      return ended.length;
    }),
  );

/** As `endImpersonationsBy`, but only once `userId` is gone, banned or no longer an admin. */
export const endImpersonationsUnlessAdmin = (userId: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const ended = await db
        .delete(session)
        .where(and(eq(session.impersonatedBy, userId), sql`not ${activeAdmin(userId)}`))
        .returning({ id: session.id });
      return ended.length;
    }),
  );
