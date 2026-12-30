import {
  adminAuditLog,
  and,
  inArray,
  invitation,
  isNotNull,
  ocrRounds,
  session,
  sql,
  stepUpEvents,
  type SQL,
  verification,
} from "@receipt-ocr/db";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { Db } from "./services";

/** A day past expiry, so a session refreshed at the last moment is never deleted under its user. */
const SESSION_RETENTION_DAYS = 1;
/** Far past what the lockout (15 minutes) and the TOTP replay check (the current step) read. */
const STEP_UP_EVENT_RETENTION_DAYS = 90;
/** Counted from expiry, so an answered or lapsed invitation goes about 37 days after it was sent. */
const INVITATION_RETENTION_DAYS = 30;
const ADMIN_AUDIT_RETENTION_YEARS = 2;
/**
 * Better Auth deletes a verification row only when it reads it, so links nobody opens (sign-up,
 * reset, email change) and lapsed trusted-device rows would stay forever. None is usable after expiry.
 */
const VERIFICATION_RETENTION_DAYS = 1;
/** Quota counts at most the current UTC month. */
const ALLOWANCE_KEY_RETENTION_DAYS = 32;

/**
 * Deletes up to `limit` rows matching `expired` and returns how many. The delete repeats the
 * predicate on the locked rows, so a row changed between the two reads (a refreshed session) stays.
 */
const purgeWhere = (table: PgTable, id: PgColumn, expired: () => SQL) => (limit: number) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const ids = db.select({ id }).from(table).where(expired()).limit(limit);
      const deleted = await db
        .delete(table)
        .where(and(inArray(id, ids), expired()))
        .returning({ id });
      return deleted.length;
    }),
  );

const olderThan = (column: PgColumn, interval: SQL) => sql`${column} < now() - ${interval}`;

export const purgeExpiredSessions = purgeWhere(session, session.id, () =>
  olderThan(session.expiresAt, sql`make_interval(days => ${SESSION_RETENTION_DAYS})`),
);

export const purgeStepUpEvents = purgeWhere(stepUpEvents, stepUpEvents.id, () =>
  olderThan(stepUpEvents.createdAt, sql`make_interval(days => ${STEP_UP_EVENT_RETENTION_DAYS})`),
);

export const purgeInvitations = purgeWhere(invitation, invitation.id, () =>
  olderThan(invitation.expiresAt, sql`make_interval(days => ${INVITATION_RETENTION_DAYS})`),
);

export const purgeAdminAuditLog = purgeWhere(adminAuditLog, adminAuditLog.id, () =>
  olderThan(adminAuditLog.createdAt, sql`make_interval(years => ${ADMIN_AUDIT_RETENTION_YEARS})`),
);

export const purgeVerifications = purgeWhere(verification, verification.id, () =>
  olderThan(verification.expiresAt, sql`make_interval(days => ${VERIFICATION_RETENTION_DAYS})`),
);

/** Clears the owner's key from up to `limit` old ledger rows and returns how many; the rows stay. */
export const clearAllowanceKeys = (limit: number) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const ids = db
        .select({ id: ocrRounds.id })
        .from(ocrRounds)
        .where(
          and(
            isNotNull(ocrRounds.allowanceKey),
            olderThan(
              ocrRounds.createdAt,
              sql`make_interval(days => ${ALLOWANCE_KEY_RETENTION_DAYS})`,
            ),
          ),
        )
        .limit(limit);
      const cleared = await db
        .update(ocrRounds)
        .set({ allowanceKey: null })
        .where(inArray(ocrRounds.id, ids))
        .returning({ id: ocrRounds.id });
      return cleared.length;
    }),
  );
