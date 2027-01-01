import { Cause, Effect, Exit, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";
import { PaddleApiError, type PaddleErrorCode } from "../../../src/billing/paddle";
import { Billing, providerFailure } from "../../../src/billing/service";
import { DbError, NotConfigured } from "../../../src/errors";
import {
  BILLING_CUSTOMER_EMAIL,
  billingCustomerEmailJob,
} from "../../../src/jobs/billing-apply-job";
import { billingCustomerEmail } from "../../../src/jobs/kinds/billing-customer-email";
import { JOB_REGISTRY } from "../../../src/jobs/registry";

const unused = () => Effect.die("not used");

const runWith = (sync: (typeof Billing.Service)["syncCustomerEmail"]) =>
  Effect.runPromiseExit(
    billingCustomerEmail.run({ userId: "u1" }, {} as never).pipe(
      Effect.provide(
        Layer.succeed(Billing, {
          receiveWebhook: unused,
          portalLinks: unused,
          createCheckout: unused,
          cancelNow: unused,
          syncCustomerEmail: sync,
        }),
      ),
    ),
  );

const refusedWith = (status: number, code: PaddleErrorCode | null = null) =>
  runWith(() => Effect.fail(providerFailure("m", new PaddleApiError(status, "status", code))));

const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Option.getOrNull(Cause.findErrorOption(exit.cause)) : null;

describe("billing customer email job", () => {
  it("is registered, and carries the user's id but no address", () => {
    expect(JOB_REGISTRY[BILLING_CUSTOMER_EMAIL]).toBe(billingCustomerEmail);
    expect(billingCustomerEmailJob("u1")).toMatchObject({ payload: { userId: "u1" } });
  });

  it("is done when the customers were updated, there are none, or billing is off", async () => {
    expect(await runWith(() => Effect.succeed(1))).toEqual(Exit.succeed({ updated: 1 }));
    expect(await runWith(() => Effect.succeed(0))).toEqual(Exit.succeed({ updated: 0 }));
    expect(await runWith(() => Effect.fail(new NotConfigured({ message: "off" })))).toEqual(
      Exit.succeed({ updated: 0 }),
    );
  });

  it("retries what can pass, and stops on a refused key or request", async () => {
    const retry = (kind: string) => ({ _tag: "RetryableJobError", kind });
    const stop = (kind: string) => ({ _tag: "NonRetryableJobError", kind });
    expect(failure(await refusedWith(503))).toMatchObject(retry("provider-error"));
    expect(failure(await refusedWith(429))).toMatchObject(retry("provider-error"));
    expect(failure(await refusedWith(409, "customer_already_exists"))).toMatchObject(
      retry("provider-conflict"),
    );
    expect(
      failure(await runWith(() => Effect.fail(new DbError({ message: "down" })))),
    ).toMatchObject(retry("db-error"));
    expect(failure(await refusedWith(403))).toMatchObject(stop("provider-auth"));
    expect(failure(await refusedWith(400, "customer_email_invalid"))).toMatchObject(
      stop("provider-refused"),
    );
  });
});
