import { jobs, user } from "@receipt-ocr/db";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import { NotFound, type DbError } from "../../errors";
import { startNewsletterOptIn, type NewsletterGateway } from "../../newsletter";
import { Db } from "../../services";
import { annotateEvent } from "../../telemetry/current";
import { logger } from "../../telemetry/logger";
import { errorFields } from "../../telemetry/redact";
import {
  NonRetryableJobError,
  RetryableJobError,
  type JobContext,
  type JobDefinition,
} from "../definition";
import { enqueueJob } from "../queue";

export const NEWSLETTER_OPT_IN = "email.newsletter-opt-in";
const MAX_ATTEMPTS = 5;

/** How long Resend remembers an idempotency key. */
const PROVIDER_KEY_MS = 24 * 60 * 60_000;

export const newsletterOptInPayload = z.object({
  userId: z.string().min(1),
  /** Epoch ms the confirmation mail was first made; written by the job itself. */
  mailMadeAt: z.number().int().optional(),
});
export type NewsletterOptInPayload = z.infer<typeof newsletterOptInPayload>;

/**
 * Queues the product-updates confirmation mail for the account with this address. The job holds the
 * account's id, never the address. False when one is already waiting for the account.
 */
export const enqueueNewsletterOptIn = (
  email: string,
): Effect.Effect<boolean, DbError | NotFound, Db> =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    const [account] = yield* use((db) =>
      db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1),
    );
    if (!account) return yield* new NotFound({ message: "No account to queue the opt-in for." });
    const result = yield* use((db) =>
      enqueueJob(db, {
        kind: NEWSLETTER_OPT_IN,
        payload: { userId: account.id } satisfies NewsletterOptInPayload,
        maxAttempts: MAX_ATTEMPTS,
        // Behind receipts, like the welcome.
        priority: 10,
        idempotencyKey: `newsletter-opt-in:${account.id}`,
        userId: account.id,
      }),
    );
    return "id" in result;
  });

/**
 * When the mail was made. The link's expiry is part of the mail, and the provider only recognises a
 * repeat with the same content, so the first attempt to send records the time and later ones reuse
 * it. Past the provider's memory of the key there is nothing to match, so the mail is made anew.
 */
const mailMadeAt = (payload: NewsletterOptInPayload, { job, worker }: JobContext) =>
  Effect.gen(function* () {
    const now = Date.now();
    const earlier = payload.mailMadeAt;
    if (earlier !== undefined && now - earlier < PROVIDER_KEY_MS) return earlier;
    const { use } = yield* Db;
    const saved = yield* use((db) =>
      db
        .update(jobs)
        .set({ payload: { ...payload, mailMadeAt: now } satisfies NewsletterOptInPayload })
        .where(
          and(
            eq(jobs.id, job.id),
            eq(jobs.state, "running"),
            eq(jobs.lockedBy, worker),
            eq(jobs.attempts, job.attempts),
          ),
        )
        .returning({ id: jobs.id }),
    );
    // Reaped or cancelled meanwhile, so this run must not send.
    if (saved.length === 0)
      return yield* new RetryableJobError({ kind: "newsletter-opt-in-failed" });
    return now;
  });

export type NewsletterOptInResult =
  | { kind: "skipped"; reason: "user-gone" | "opted_out" | "rate_limited" | "invalid" }
  | { kind: "sent"; delivered: boolean };

export const newsletterOptIn: JobDefinition<NewsletterOptInPayload, Db | NewsletterGateway> = {
  kind: NEWSLETTER_OPT_IN,
  payload: newsletterOptInPayload,
  maxAttempts: MAX_ATTEMPTS,
  leaseSeconds: 60,
  backoff: { baseMs: 30_000, capMs: 30 * 60_000 },

  run: (payload, context) =>
    Effect.gen(function* () {
      const { use } = yield* Db;
      const [account] = yield* use((db) =>
        db.select({ email: user.email }).from(user).where(eq(user.id, payload.userId)).limit(1),
      );
      if (!account) return { kind: "skipped", reason: "user-gone" } satisfies NewsletterOptInResult;
      const outcome = yield* startNewsletterOptIn(account.email, "product_updates", {
        // With the time, so a mail made anew never meets the key of the one it replaces.
        mail: mailMadeAt(payload, context).pipe(
          Effect.map((madeAt) => ({ madeAt, idempotencyKey: `job:${context.job.id}:${madeAt}` })),
        ),
        // One job sends at most one mail, so its retries don't use up the address's hourly cap.
        capped: context.attempt === 1,
      });
      const newsletter = outcome === "sent" ? "confirm_sent" : outcome;
      yield* annotateEvent({ newsletter });
      if (outcome === "failed")
        return yield* new RetryableJobError({ kind: "newsletter-opt-in-failed" });
      if (outcome === "conflict")
        return yield* new NonRetryableJobError({ kind: "email-idempotency-conflict" });
      logger.info({ event: "newsletter.sign_up_opt_in", unit: "log", newsletter });
      if (outcome === "sent" || outcome === "not_configured")
        return { kind: "sent", delivered: outcome === "sent" } satisfies NewsletterOptInResult;
      return { kind: "skipped", reason: outcome } satisfies NewsletterOptInResult;
    }).pipe(
      Effect.catchAll((error) =>
        error instanceof RetryableJobError || error instanceof NonRetryableJobError
          ? Effect.fail(error)
          : Effect.zipRight(
              annotateEvent({ error: errorFields(error) }),
              Effect.fail(new RetryableJobError({ kind: "newsletter-opt-in-error" })),
            ),
      ),
    ),
};
