import "server-only";
import type { AppServices } from "@receipt-ocr/core";
import { Effect } from "effect";
import { runtime } from "../runtime";
import { hasAdminRole } from "../step-up-paths";
import { productEventsOn, track } from "./analytics";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Coarse on purpose: an exact age would give away the sign-up day. */
const ACCOUNT_AGES = [
  { age: "day", underDays: 1 },
  { age: "week", underDays: 7 },
  { age: "month", underDays: 30 },
  { age: "year", underDays: 365 },
] as const;

export function accountAge(createdAt: Date, now: number) {
  const days = (now - createdAt.getTime()) / DAY_MS;
  return ACCOUNT_AGES.find(({ underDays }) => days < underDays)?.age ?? "older";
}

/** The plan, read before a delete removes what decides it. Undefined when it can't be read: the delete goes on. */
export async function planBeforeDelete(
  plan: Effect.Effect<{ plan: string }, unknown, AppServices>,
): Promise<string | undefined> {
  if (!productEventsOn()) return undefined;
  return runtime.runPromise(plan.pipe(Effect.timeout("2 seconds"))).then(
    (found) => found.plan,
    () => undefined,
  );
}

type Leaver = { id: string; createdAt: Date; role?: string | null };
type Left = { plan: string | undefined; receipts: number };

// Better Auth hands the same user object to beforeDelete and afterDelete.
const leaving = new WeakMap<Leaver, Left>();

export function noteLeaver(user: Leaver, left: Left): void {
  leaving.set(user, left);
}

/**
 * Nothing in it says who left. So PostHog's internal-user filter can't leave out a platform
 * admin's own account, and we do.
 */
export function trackAccountDeleted(user: Leaver, now = Date.now()): void {
  if (hasAdminRole(user.role)) return;
  track({
    name: "account_deleted",
    userId: null,
    props: { ...leaving.get(user), age: accountAge(user.createdAt, now) },
  });
}
