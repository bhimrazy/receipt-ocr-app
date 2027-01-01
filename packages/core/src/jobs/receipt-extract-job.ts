import { z } from "zod";
import type { PlanId } from "../plans";
import type { NewJob } from "./definition";

/** Reads one round of one receipt: an upload, or a user's retry. */
export const RECEIPT_EXTRACT = "receipt.extract";

/** Automatic attempts per round (roughly 10 s, 20 s, 40 s apart), then the receipt fails. */
export const RECEIPT_EXTRACT_MAX_ATTEMPTS = 4;

/**
 * Lower runs first: anyone waiting on one receipt goes ahead of every batch, and Pro ahead of Free
 * within each.
 */
const EXTRACT_PRIORITY = {
  single: { pro: 0, free: 1 },
  batch: { pro: 4, free: 5 },
} as const satisfies Record<string, Record<PlanId, number>>;

export const extractPriority = (plan: PlanId, batch: boolean) =>
  EXTRACT_PRIORITY[batch ? "batch" : "single"][plan];

export const receiptExtractPayload = z.object({
  receiptId: z.uuid(),
  organizationId: z.string().min(1),
  userId: z.string().min(1),
  /** `receipts.attempts` when enqueued; the job may only write that round. */
  round: z.number().int().min(1),
  /** Set when an admin enqueued it while impersonating; the attempt event carries it. */
  impersonatedBy: z.string().min(1).optional(),
});

export type ReceiptExtractPayload = z.infer<typeof receiptExtractPayload>;

/** The job for one round. Its key makes a replayed upload or double-clicked retry a no-op. */
export const receiptExtractJob = (payload: ReceiptExtractPayload, priority: number): NewJob => ({
  kind: RECEIPT_EXTRACT,
  payload,
  priority,
  maxAttempts: RECEIPT_EXTRACT_MAX_ATTEMPTS,
  idempotencyKey: `receipt:${payload.receiptId}:round:${payload.round}`,
  receiptId: payload.receiptId,
  organizationId: payload.organizationId,
  userId: payload.userId,
});
