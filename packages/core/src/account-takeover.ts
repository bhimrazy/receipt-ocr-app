import {
  account,
  and,
  billingCheckouts,
  billingSubscriptions,
  eq,
  invitation,
  jobs,
  member,
  ne,
  ocrRounds,
  or,
  organization,
  passkey,
  receiptGroups,
  receipts,
  session,
  sql,
  stepUpEvents,
  supportMessages,
  twoFactor,
  user,
  verification,
  type SQL,
} from "@receipt-ocr/db";
import { Effect } from "effect";
import { transact, type Tx } from "./audit";
import { Db } from "./services";

export interface TakeOverInput {
  userId: string;
  email: string;
  /** The new credential. `keep` leaves the row's current password (a reset just set it). */
  password: { hash: string } | "keep";
  /** A new display name; omitted keeps the current one. */
  name?: string;
  /** `email` is listed as a first admin: the role is written with the confirmation. */
  grantAdmin?: boolean;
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
    // With any this account started as someone else: those rows carry the other user's id.
    await tx
      .delete(session)
      .where(or(eq(session.userId, row.id), eq(session.impersonatedBy, row.id)));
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
        // A sign-up can carry an image URL; it goes with the rest of what was there before.
        image: null,
        ...(input.name ? { name: input.name } : {}),
        ...(input.grantAdmin ? { role: "admin" } : {}),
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

/** Whether a Google or GitHub account is linked here, and if so whether its user is confirmed. */
export const findProviderLink = (providerId: string, accountId: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const [row] = await db
        .select({ emailVerified: user.emailVerified })
        .from(account)
        .innerJoin(user, eq(user.id, account.userId))
        .where(and(eq(account.providerId, providerId), eq(account.accountId, accountId)))
        .limit(1);
      return row ?? null;
    }),
  );

const anyOf = async (tx: Tx, checks: SQL[]) => {
  const found = sql.join(
    checks.map((check) => sql`exists (${check})`),
    sql` or `,
  );
  const { rows } = await tx.execute<{ found: boolean }>(sql`select (${found}) as found`);
  return rows[0]?.found !== false;
};

export type UnusedDeletion = { userId: string; deleted: boolean };

/**
 * Deletes the unconfirmed account at `email` if nobody has used it: nothing but a password, and
 * at most the empty personal workspace sign-up made. Anything else keeps it (`deleted: false`);
 * null when the address has no unconfirmed account. All in one transaction, so a refusal or an
 * error leaves everything as it was.
 *
 * The checks are separate statements after each lock on purpose: a query that waited for a lock
 * re-reads only the locked row, so a session committed meanwhile would be missed inside it. The
 * locks then hold back new sessions, links, members and receipts (their foreign keys wait) and a
 * confirmation (`takeOverUnverified` takes the same user lock). The workspace is locked with NOWAIT
 * because other writers lock it before the user: a busy workspace is one in use.
 */
export const deleteUnusedUnverified = (email: string) =>
  transact(async (tx): Promise<UnusedDeletion | null> => {
    const [row] = await tx
      .select({ id: user.id, role: user.role, plan: user.plan, banned: user.banned })
      .from(user)
      .where(and(eq(user.email, email), eq(user.emailVerified, false)))
      .for("update")
      .limit(1);
    if (!row) return null;
    const { id } = row;
    const kept = { userId: id, deleted: false };
    if (row.banned || row.role !== "user" || row.plan !== "free") return kept;

    const memberships = await tx
      .select({ organizationId: member.organizationId, role: member.role })
      .from(member)
      .where(eq(member.userId, id));
    const [own, another] = memberships;
    if (another || (own && own.role !== "owner")) return kept;
    if (own) {
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, own.organizationId))
        .for("update", { noWait: true });
    }
    const org = own?.organizationId ?? null;
    const used = await anyOf(tx, [
      sql`select 1 from ${session} where ${session.userId} = ${id}`,
      sql`select 1 from ${account} where ${and(eq(account.userId, id), ne(account.providerId, "credential"))}`,
      sql`select 1 from ${passkey} where ${passkey.userId} = ${id}`,
      sql`select 1 from ${twoFactor} where ${twoFactor.userId} = ${id}`,
      sql`select 1 from ${stepUpEvents} where ${stepUpEvents.userId} = ${id}`,
      // By workspace only: sign-up itself can queue a job under the user's id (the newsletter opt-in).
      sql`select 1 from ${jobs} where ${jobs.organizationId} = ${org}`,
      sql`select 1 from ${member} where ${and(eq(member.organizationId, org ?? ""), ne(member.userId, id))}`,
      ...(
        [
          [receipts, receipts.organizationId, receipts.userId],
          [ocrRounds, ocrRounds.organizationId, ocrRounds.userId],
          [receiptGroups, receiptGroups.organizationId, receiptGroups.createdBy],
          [invitation, invitation.organizationId, invitation.inviterId],
          [billingSubscriptions, billingSubscriptions.organizationId, billingSubscriptions.userId],
          [billingCheckouts, billingCheckouts.organizationId, billingCheckouts.userId],
          [supportMessages, supportMessages.organizationId, supportMessages.userId],
        ] as const
      ).map(
        ([table, inOrg, byUser]) =>
          sql`select 1 from ${table} where ${inOrg} = ${org} or ${byUser} = ${id}`,
      ),
    ]);
    if (used) return kept;

    // Reset and other pending tokens store the user id as their value.
    await tx.delete(verification).where(eq(verification.value, id));
    if (org) await tx.delete(organization).where(eq(organization.id, org));
    await tx.delete(user).where(eq(user.id, id));
    return { userId: id, deleted: true };
  });
