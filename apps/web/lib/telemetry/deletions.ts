import "server-only";
import { accountPlan, type AppServices } from "@receipt-ocr/core";
import { Effect } from "effect";
import { runtime } from "../runtime";
import { hasAdminRole } from "../step-up-paths";
import { productEventsOn, track } from "./analytics";

const DAY_MS = 24 * 60 * 60 * 1000;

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

// Better Auth hands the same user object to beforeDelete and afterDelete.
const plans = new WeakMap<Leaver, string>();

export async function noteLeaver(user: Leaver): Promise<void> {
  const plan = await planBeforeDelete(accountPlan(user.id));
  if (plan) plans.set(user, plan);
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
    props: {
      plan: plans.get(user),
      age_days: Math.floor((now - new Date(user.createdAt).getTime()) / DAY_MS),
    },
  });
}
