import "server-only";
import { billingCustomerEmailJob, forgetEmailProofs, isEmailOf, JobQueue } from "@receipt-ocr/core";
import { Effect } from "effect";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";

/**
 * Better Auth calls that are changing a user's email. Only the update's `before` hook sees which
 * fields are written and only its `after` hook sees the user; both get the same context object.
 */
const emailChanges = new WeakSet<object>();

/**
 * For `databaseHooks.user.update.before`. Emails are unique, so a write of one that is already
 * stored can only succeed for the user who has it: nothing changes.
 */
export async function noteEmailChange(data: { email?: unknown }, ctx: object | null) {
  if (!ctx || typeof data.email !== "string") return;
  if (!(await runtime.runPromise(isEmailOf(data.email)))) emailChanges.add(ctx);
}

/** For `databaseHooks.user.update.after`. The email has already changed, so a failure is logged. */
export async function forgetEmailProofsOnChange(user: { id: string }, ctx: object | null) {
  if (!ctx || !emailChanges.has(ctx)) return;
  try {
    await runtime.runPromise(forgetEmailProofs(user.id));
  } catch (error) {
    logger.error({
      event: "auth.emailed_links_forget_failed",
      unit: "log",
      user_id: user.id,
      error: errorFields(error),
    });
  }
}

/**
 * For `databaseHooks.user.update.after`, so every way of changing the email is covered. The email
 * has already changed, so a failure is logged; the user's next checkout or portal visit queues it again.
 */
export async function queueBillingEmailOnChange(user: { id: string }, ctx: object | null) {
  if (!ctx || !emailChanges.has(ctx)) return;
  try {
    await runtime.runPromise(
      Effect.flatMap(JobQueue, (queue) => queue.enqueue(billingCustomerEmailJob(user.id))),
    );
  } catch (error) {
    logger.error({
      event: "billing.customer_email_enqueue_failed",
      unit: "log",
      user_id: user.id,
      error: errorFields(error),
    });
  }
}

/**
 * Whether the user a request loaded still has that email. Checked once the link or code is stored
 * and just before it is sent, so nothing goes to an address the user changed in between.
 */
export const isStillEmailOf = (user: { id: string; email: string }): Promise<boolean> =>
  runtime.runPromise(isEmailOf(user.email, user.id));
