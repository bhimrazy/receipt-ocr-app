import "server-only";
import { enqueueNewsletterOptIn } from "@receipt-ocr/core";
import { newsletterEnabled } from "./env";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";

export { NewsletterGatewayLive } from "./newsletter-gateway";

/** Whether a Better Auth sign-up body carries the ticked "product updates" box. */
export const wantsProductUpdates = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  (body as { newsletter?: unknown }).newsletter === true;

/**
 * Queues the double opt-in for a new account that ticked the sign-up box (an
 * `email.newsletter-opt-in` job). The account's own verification does not count as consent to this
 * list, so the same confirmation mail goes out. Never throws: a failure here must not fail the
 * sign-up.
 */
export async function requestProductUpdates(email: string): Promise<void> {
  if (!newsletterEnabled) return;
  try {
    await runtime.runPromise(enqueueNewsletterOptIn(email));
  } catch (error) {
    logger.error({
      event: "newsletter.sign_up_enqueue_failed",
      unit: "log",
      error: errorFields(error),
    });
  }
}
