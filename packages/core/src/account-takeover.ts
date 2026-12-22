import { account, and, eq, passkey, session, twoFactor, user, verification } from "@receipt-ocr/db";
import { transact } from "./audit";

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
