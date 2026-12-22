import {
  account,
  and,
  eq,
  passkey,
  session,
  sql,
  twoFactor,
  user,
  verification,
} from "@receipt-ocr/db";
import { Effect } from "effect";
import { transact } from "./audit";
import { Db } from "./services";

export interface TakeOverInput {
  userId: string;
  email: string;
  /** The new credential. `keep` leaves the row's current password (a reset just set it). */
  password: { hash: string } | "keep";
  /** A new display name; omitted keeps the current one. */
  name?: string;
}

/**
 * Hands a never-confirmed account to the person who just proved its inbox: in one transaction,
 * every way in that someone else could have added before the address was confirmed (passwords,
 * Google or GitHub links, sessions, passkeys, an authenticator, outstanding reset or trust
 * tokens) is removed, the new credential is set and the address is marked confirmed.
 *
 * True when this call took the row over; false when no unconfirmed row with that id and
 * address exists (already confirmed, deleted or changed), and then nothing was written.
 */
export const takeOverUnverified = (input: TakeOverInput) =>
  transact(async (tx) => {
    const [row] = await tx
      .select({ id: user.id })
      .from(user)
      .where(
        and(eq(user.id, input.userId), eq(user.email, input.email), eq(user.emailVerified, false)),
      )
      .for("update")
      .limit(1);
    if (!row) return false;
    let hash: string | null = null;
    if (input.password === "keep") {
      const [credential] = await tx
        .select({ password: account.password })
        .from(account)
        .where(and(eq(account.userId, row.id), eq(account.providerId, "credential")))
        .limit(1);
      hash = credential?.password ?? null;
    } else {
      hash = input.password.hash;
    }
    await tx.delete(account).where(eq(account.userId, row.id));
    await tx.delete(session).where(eq(session.userId, row.id));
    await tx.delete(passkey).where(eq(passkey.userId, row.id));
    await tx.delete(twoFactor).where(eq(twoFactor.userId, row.id));
    // Reset, deletion and trusted-device rows store the user id as their value.
    await tx.delete(verification).where(eq(verification.value, row.id));
    if (hash) {
      const now = new Date();
      await tx.insert(account).values({
        id: crypto.randomUUID(),
        accountId: row.id,
        providerId: "credential",
        userId: row.id,
        password: hash,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx
      .update(user)
      .set({
        emailVerified: true,
        twoFactorEnabled: false,
        ...(input.name ? { name: input.name } : {}),
        updatedAt: new Date(),
      })
      .where(eq(user.id, row.id));
    return true;
  });

/** The account a confirmation link names (its id and address), confirmed or not. */
export const findAccountForLink = (userId: string, email: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ email: user.email, emailVerified: user.emailVerified })
        .from(user)
        .where(and(eq(user.id, userId), eq(user.email, email)))
        .limit(1);
      return row ?? null;
    }),
  );

/**
 * An unconfirmed account a provider-confirmed Google or GitHub sign-in may replace: nothing but a
 * password on it and no session, so nobody has used it. Null otherwise.
 */
export const findReplaceableUnverified = (email: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ id: user.id })
        .from(user)
        .where(
          and(
            eq(user.email, email),
            eq(user.emailVerified, false),
            sql`not exists (select 1 from ${account} a where a.user_id = ${user.id} and a.provider_id <> 'credential')`,
            sql`not exists (select 1 from ${session} s where s.user_id = ${user.id})`,
            sql`not exists (select 1 from ${passkey} p where p.user_id = ${user.id})`,
          ),
        )
        .limit(1);
      return row?.id ?? null;
    }),
  );
