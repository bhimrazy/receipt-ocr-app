import { Effect } from "effect";
import { PaddleApiError } from "../../billing/paddle";
import { Billing, refusedRequest } from "../../billing/service";
import type { BillingProviderError } from "../../errors";
import { annotateEvent } from "../../telemetry/current";
import { errorFields } from "../../telemetry/redact";
import {
  NonRetryableJobError,
  RetryableJobError,
  type JobDefinition,
  type JobFailure,
} from "../definition";
import {
  BILLING_CUSTOMER_EMAIL,
  billingCustomerEmailPayload,
  type BillingCustomerEmailPayload,
} from "../billing-apply-job";

/**
 * A conflict retries: the customer holding the new address may be about to move too. Any other
 * refusal is dead at once and shows in the admin jobs list.
 */
const failureFor = (error: BillingProviderError): JobFailure => {
  const status = error.cause instanceof PaddleApiError ? error.cause.status : null;
  if (status === 401 || status === 403) return new NonRetryableJobError({ kind: "provider-auth" });
  if (status === 409 || error.providerCode === "customer_already_exists")
    return new RetryableJobError({ kind: "provider-conflict" });
  if (refusedRequest(error)) return new NonRetryableJobError({ kind: "provider-refused" });
  return new RetryableJobError({ kind: "provider-error" });
};

/**
 * Gives the customers recorded for a user the account's current email. It is read when the job runs,
 * so a late or repeated run is right. Done without a call when billing is off or there is no customer.
 */
export const billingCustomerEmail: JobDefinition<BillingCustomerEmailPayload, Billing> = {
  kind: BILLING_CUSTOMER_EMAIL,
  payload: billingCustomerEmailPayload,
  maxAttempts: 8,
  leaseSeconds: 60,
  backoff: { baseMs: 30_000, capMs: 60 * 60_000 },

  run: ({ userId }) =>
    Effect.flatMap(Billing, (billing) => billing.syncCustomerEmail(userId)).pipe(
      Effect.map((updated) => ({ updated })),
      Effect.catchTags({
        NotConfigured: () => Effect.succeed({ updated: 0 }),
        DbError: (error) =>
          Effect.zipRight(
            annotateEvent({ error: errorFields(error) }),
            Effect.fail(new RetryableJobError({ kind: "db-error" })),
          ),
        BillingProviderError: (error) =>
          Effect.zipRight(
            annotateEvent({
              billing: { provider_error_code: error.providerCode },
              error: errorFields(error),
            }),
            Effect.fail(failureFor(error)),
          ),
      }),
    ),
};
