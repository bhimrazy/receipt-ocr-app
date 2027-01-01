import {
  and,
  eq,
  isNull,
  ne,
  session,
  sql,
  stepUpCodes,
  user,
  verification,
} from "@receipt-ocr/db";
import { Effect } from "effect";
import { transact } from "./audit";
import { Db } from "./services";
import { TRUST_DEVICE_STORED_PREFIX } from "./step-up/store";

/** Whether this is a user's email now, for one user or any. Addresses are stored in lower case. */
export const isEmailOf = (email: string, userId?: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.email, email.toLowerCase()), userId ? eq(user.id, userId) : undefined))
        .limit(1);
      return Boolean(row);
    }),
  );

/** The account an email-change link names, and whether another account has the new address now. */
export const findEmailChange = (userId: string, newEmail: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ email: user.email, emailVerified: user.emailVerified })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);
      if (!row) return null;
      const [other] = await db
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.email, newEmail), ne(user.id, userId)))
        .limit(1);
      return { ...row, taken: Boolean(other) };
    }),
  );

/**
 * After the user's email changed: what was sent to the old address, or proved with it, stops
 * counting. Pending reset and deletion links go: identifiers are hashed, so every row but device
 * trust does, a two-step sign-in waiting for its code included. Unused step-up codes are spent
 * (kept, so they still count towards the send limit).
 *
 * Emailed-code step-ups are cleared on every session. The link that completes the change is often
 * opened in another browser, so the session that asked for it isn't known here; asking it again
 * costs one code, sent to the new address. A step-up with a factor stays.
 */
export const forgetEmailProofs = (userId: string) =>
  transact(async (tx) => {
    await tx
      .delete(verification)
      .where(
        and(
          eq(verification.value, userId),
          sql`${verification.identifier} not like ${`${TRUST_DEVICE_STORED_PREFIX}%`}`,
        ),
      );
    await tx
      .update(stepUpCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(stepUpCodes.userId, userId), isNull(stepUpCodes.consumedAt)));
    await tx
      .update(session)
      .set({ stepUpAt: null, stepUpMethod: null })
      .where(and(eq(session.userId, userId), eq(session.stepUpMethod, "email")));
  });
