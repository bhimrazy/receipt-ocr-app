import { z } from "zod";
import type { NewJob } from "./definition";

/** Applies one stored billing webhook (`billing_events` row) to its subscription. */
export const BILLING_APPLY_EVENT = "billing.apply_event";

export const billingApplyPayload = z.object({ eventId: z.uuid() });

export type BillingApplyPayload = z.infer<typeof billingApplyPayload>;

/** Keyed by the event row, so a job can't be enqueued twice for one event. */
export const billingApplyJob = (payload: BillingApplyPayload): NewJob => ({
  kind: BILLING_APPLY_EVENT,
  payload,
  priority: 0,
  maxAttempts: 8,
  idempotencyKey: `billing:event:${payload.eventId}`,
});

/** Gives a user's provider customer the account's current email. */
export const BILLING_CUSTOMER_EMAIL = "billing.customer_email";

export const billingCustomerEmailPayload = z.object({ userId: z.string().min(1) });

export type BillingCustomerEmailPayload = z.infer<typeof billingCustomerEmailPayload>;

/**
 * No idempotency key: it would drop a second change made while the first one's job is running.
 * Repeats are harmless, since each run reads the email itself.
 */
export const billingCustomerEmailJob = (userId: string): NewJob => ({
  kind: BILLING_CUSTOMER_EMAIL,
  payload: { userId } satisfies BillingCustomerEmailPayload,
  maxAttempts: 8,
  userId,
});

/** Checks, once, whether a full refund kept waiting for its transaction ever resolved. */
export const BILLING_REFUND_WAIT_CHECK = "billing.refund_wait_check";

/**
 * Paddle retries a failed live delivery for about two days (developer.paddle.com, "Respond
 * to webhooks", checked 2026-11-13). A refund still waiting a day past that won't resolve
 * on its own.
 */
export const REFUND_WAIT_ALERT_MS = 3 * 86_400_000;

/** Runs after maintenance work: nothing waits on it. */
const PRIORITY_CHECK = 9;

/**
 * Keyed by the provider's adjustment id, so a retried apply, or the same refund reported by both
 * `adjustment.created` and `adjustment.updated`, enqueues one check.
 */
export const refundWaitCheckJob = (
  payload: BillingApplyPayload,
  adjustmentId: string,
  now: Date,
): NewJob => ({
  kind: BILLING_REFUND_WAIT_CHECK,
  payload,
  priority: PRIORITY_CHECK,
  maxAttempts: 8,
  idempotencyKey: `billing:refund-wait:${adjustmentId}`,
  runAt: new Date(now.getTime() + REFUND_WAIT_ALERT_MS),
});
