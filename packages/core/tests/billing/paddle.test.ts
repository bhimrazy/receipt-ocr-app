import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cancelPaddleSubscription,
  createPaddleCheckoutTransaction,
  createPaddleCustomer,
  createPaddlePortalSession,
  findPaddleCustomer,
  paddleCustomerHasPayments,
  PaddleApiError,
  PADDLE_ERROR_CODES,
  paddleErrorCode,
  parsePaddleEvent,
  SIGNATURE_TOLERANCE_SECONDS,
  updatePaddleCustomerEmail,
  verifyPaddleSignature,
} from "../../src/billing/paddle";

/** Trimmed from a sandbox run of docs/runbooks/paddle-sandbox-tests.md, with placeholder ids. */
const sandboxEvents: unknown[] = JSON.parse(
  readFileSync(
    new URL("fixtures/paddle-sandbox-subscription-changes.json", import.meta.url),
    "utf8",
  ),
);

const secret = "pdl_ntfset_test_secret";
const nowMs = Date.UTC(2026, 10, 8, 12, 0, 0);
const ts = Math.floor(nowMs / 1000);
const sign = (body: string, at = ts, key = secret) =>
  `ts=${at};h1=${createHmac("sha256", key).update(`${at}:${body}`).digest("hex")}`;

const subscriptionBody = (
  overrides: Record<string, unknown> = {},
  data: Record<string, unknown> = {},
) =>
  JSON.stringify({
    event_id: "evt_01hv8x2a7mc9w5b4ytm2z1k0aa",
    event_type: "subscription.created",
    occurred_at: "2026-11-08T12:00:00.123456Z",
    notification_id: "ntf_01hv8x2a7mc9w5b4ytm2z1k0ab",
    data: {
      id: "sub_01hv8x2a7mc9w5b4ytm2z1k0ac",
      status: "active",
      customer_id: "ctm_01hv8x2a7mc9w5b4ytm2z1k0ad",
      custom_data: { workspaceId: "org_1", userId: "user_1" },
      items: [{ price: { id: "pri_month" }, quantity: 1 }],
      billing_cycle: { interval: "month", frequency: 1 },
      current_billing_period: {
        starts_at: "2026-11-08T12:00:00Z",
        ends_at: "2026-12-08T12:00:00Z",
      },
      scheduled_change: null,
      canceled_at: null,
      updated_at: "2026-11-08T12:00:00.654321Z",
      transaction_id: "txn_01hv8x2a7mc9w5b4ytm2z1k0ae",
      ...data,
    },
    ...overrides,
  });

describe("verifyPaddleSignature", () => {
  const body = subscriptionBody();

  it("accepts Paddle's ts/h1 HMAC-SHA256 over `ts:body`", () => {
    expect(verifyPaddleSignature(body, sign(body), secret, nowMs)).toBe("ok");
  });

  it("accepts any matching h1, for secret rotation", () => {
    const good = sign(body).split(";")[1]!;
    expect(
      verifyPaddleSignature(body, `ts=${ts};h1=${"0".repeat(64)};${good}`, secret, nowMs),
    ).toBe("ok");
  });

  it("refuses a missing, malformed or wrong signature", () => {
    expect(verifyPaddleSignature(body, null, secret, nowMs)).toBe("missing-signature");
    expect(verifyPaddleSignature(body, "garbage", secret, nowMs)).toBe("bad-signature");
    expect(verifyPaddleSignature(body, `ts=${ts}`, secret, nowMs)).toBe("bad-signature");
    expect(verifyPaddleSignature(body, `ts=${ts};h1=zz`, secret, nowMs)).toBe("bad-signature");
    expect(verifyPaddleSignature(body, sign(body, ts, "other-secret"), secret, nowMs)).toBe(
      "bad-signature",
    );
  });

  it("refuses a body changed after signing, even by whitespace", () => {
    expect(verifyPaddleSignature(`${body} `, sign(body), secret, nowMs)).toBe("bad-signature");
  });

  it("refuses a timestamp outside the tolerance, either way", () => {
    const old = ts - SIGNATURE_TOLERANCE_SECONDS - 1;
    const ahead = ts + SIGNATURE_TOLERANCE_SECONDS + 1;
    expect(verifyPaddleSignature(body, sign(body, old), secret, nowMs)).toBe("stale-signature");
    expect(verifyPaddleSignature(body, sign(body, ahead), secret, nowMs)).toBe("stale-signature");
    const edge = ts - SIGNATURE_TOLERANCE_SECONDS;
    expect(verifyPaddleSignature(body, sign(body, edge), secret, nowMs)).toBe("ok");
  });
});

describe("parsePaddleEvent", () => {
  it("maps a subscription event to the provider-neutral snapshot", () => {
    const event = parsePaddleEvent(subscriptionBody());
    expect(event).toMatchObject({
      provider: "paddle",
      eventId: "evt_01hv8x2a7mc9w5b4ytm2z1k0aa",
      type: "subscription.created",
      subscription: {
        subscriptionId: "sub_01hv8x2a7mc9w5b4ytm2z1k0ac",
        customerId: "ctm_01hv8x2a7mc9w5b4ytm2z1k0ad",
        status: "active",
        priceId: "pri_month",
        interval: "month",
        cancelAtPeriodEnd: false,
        workspaceId: "org_1",
        userId: "user_1",
        transactionId: "txn_01hv8x2a7mc9w5b4ytm2z1k0ae",
      },
    });
    if (!event || event === "bad-body") throw new Error("expected an event");
    expect(event.subscription?.currentPeriodEnd?.toISOString()).toBe("2026-12-08T12:00:00.000Z");
    expect(event.subscription?.updatedAt.toISOString()).toBe("2026-11-08T12:00:00.654Z");
  });

  it("reads a scheduled cancel as cancel at period end", () => {
    const event = parsePaddleEvent(
      subscriptionBody(
        {},
        { scheduled_change: { action: "cancel", effective_at: "2026-12-08T12:00:00Z" } },
      ),
    );
    expect(event).toMatchObject({ subscription: { status: "active", cancelAtPeriodEnd: true } });
  });

  it("reads a yearly price, and missing custom data and transaction", () => {
    const event = parsePaddleEvent(
      subscriptionBody(
        {},
        {
          billing_cycle: { interval: "year", frequency: 1 },
          custom_data: null,
          transaction_id: undefined,
        },
      ),
    );
    expect(event).toMatchObject({
      subscription: { interval: "year", workspaceId: null, userId: null, transactionId: null },
    });
  });

  it("keeps a completed transaction's id, subscription, origin and period start, nothing else", () => {
    const body = (data: unknown) =>
      JSON.stringify({
        event_id: "evt_2",
        event_type: "transaction.completed",
        occurred_at: "2026-11-08T12:00:00Z",
        data,
      });
    expect(
      parsePaddleEvent(
        body({
          id: "txn_1",
          subscription_id: "sub_1",
          origin: "subscription_recurring",
          billing_period: { starts_at: "2026-12-08T12:00:00Z", ends_at: "2027-01-08T12:00:00Z" },
          customer_id: "ctm_1",
          details: { totals: { total: "900" } },
        }),
      ),
    ).toEqual({
      provider: "paddle",
      eventId: "evt_2",
      type: "transaction.completed",
      occurredAt: new Date("2026-11-08T12:00:00Z"),
      subscription: null,
      adjustment: null,
      transaction: {
        transactionId: "txn_1",
        subscriptionId: "sub_1",
        origin: "subscription_recurring",
        billingPeriodStart: new Date("2026-12-08T12:00:00Z"),
        billingPeriodEnd: new Date("2027-01-08T12:00:00Z"),
        lines: null,
      },
    });
    expect(parsePaddleEvent(body({ id: "txn_2" }))).toMatchObject({
      transaction: {
        transactionId: "txn_2",
        subscriptionId: null,
        origin: null,
        billingPeriodStart: null,
        billingPeriodEnd: null,
      },
    });
    // Unreadable details are kept as an event with nothing to apply, not refused.
    expect(parsePaddleEvent(body({}))).toMatchObject({
      type: "transaction.completed",
      subscription: null,
      transaction: null,
    });
  });

  it("keeps each item's quantity and proration marker from a sandbox interval change and billing-date move", () => {
    const events = sandboxEvents.map((e) => parsePaddleEvent(JSON.stringify(e)));
    const transactions = events.flatMap((e) =>
      e && e !== "bad-body" && e.transaction ? [e.transaction] : [],
    );
    expect(transactions).toEqual([
      {
        transactionId: "txn_sandbox_1",
        subscriptionId: "sub_sandbox_1",
        origin: "subscription_update",
        billingPeriodStart: new Date("2026-11-14T11:44:08.927Z"),
        billingPeriodEnd: new Date("2027-11-14T11:44:08.927Z"),
        lines: [
          { quantity: 1, prorated: false, recurring: true },
          { quantity: -1, prorated: true, recurring: true },
        ],
      },
      {
        transactionId: "txn_sandbox_2",
        subscriptionId: "sub_sandbox_1",
        origin: "subscription_update",
        billingPeriodStart: new Date("2026-11-14T11:44:08.927Z"),
        billingPeriodEnd: new Date("2027-11-25T11:44:00Z"),
        lines: [{ quantity: 1, prorated: true, recurring: true }],
      },
    ]);
    // `transaction.canceled` isn't subscribed; the dashboard cancel ends the subscription at once.
    expect(events.at(-3)).toBeNull();
    expect(events.at(-1)).toMatchObject({
      type: "subscription.canceled",
      subscription: { status: "canceled", cancelAtPeriodEnd: false, currentPeriodEnd: null },
    });
  });

  it("marks a one-time price's item as not recurring", () => {
    const event = parsePaddleEvent(
      JSON.stringify({
        event_id: "evt_5",
        event_type: "transaction.completed",
        occurred_at: "2026-11-08T12:00:00Z",
        data: {
          id: "txn_5",
          origin: "subscription_update",
          items: [{ quantity: 1, proration: null, price: { id: "pri_1", billing_cycle: null } }],
        },
      }),
    );
    expect(event).toMatchObject({
      transaction: { lines: [{ quantity: 1, prorated: false, recurring: false }] },
    });
  });

  it("leaves the lines unknown when an item has no proration marker or isn't readable", () => {
    const lines = (items: unknown) =>
      parsePaddleEvent(
        JSON.stringify({
          event_id: "evt_4",
          event_type: "transaction.completed",
          occurred_at: "2026-11-08T12:00:00Z",
          data: { id: "txn_4", origin: "subscription_update", items },
        }),
      );
    const price = { billing_cycle: null };
    for (const items of [
      [{ quantity: 1, price }],
      [{ quantity: 1, proration: null }],
      [{ quantity: 1, proration: null, price: {} }],
      [{ quantity: "1", proration: null, price }],
      [],
      "x",
    ]) {
      expect(lines(items)).toMatchObject({ transaction: { transactionId: "txn_4", lines: null } });
    }
  });

  it("keeps an adjustment's ids, action, type and status, nothing else", () => {
    const event = parsePaddleEvent(
      JSON.stringify({
        event_id: "evt_3",
        event_type: "adjustment.updated",
        occurred_at: "2026-11-08T12:00:00Z",
        data: {
          id: "adj_1",
          action: "chargeback",
          type: "full",
          status: "approved",
          transaction_id: "txn_1",
          subscription_id: "sub_1",
          customer_id: "ctm_1",
          reason: "fraud",
          totals: { total: "900" },
          updated_at: "2026-11-08T12:00:00Z",
        },
      }),
    );
    expect(event).toEqual({
      provider: "paddle",
      eventId: "evt_3",
      type: "adjustment.updated",
      occurredAt: new Date("2026-11-08T12:00:00Z"),
      subscription: null,
      transaction: null,
      adjustment: {
        adjustmentId: "adj_1",
        action: "chargeback",
        type: "full",
        status: "approved",
        subscriptionId: "sub_1",
        transactionId: "txn_1",
      },
    });
  });

  it("drops event types we don't subscribe to, and refuses shapes it can't read", () => {
    expect(parsePaddleEvent(subscriptionBody({ event_type: "customer.updated" }))).toBeNull();
    expect(parsePaddleEvent("not json")).toBe("bad-body");
    expect(parsePaddleEvent(JSON.stringify({ event_type: "subscription.updated" }))).toBe(
      "bad-body",
    );
    expect(parsePaddleEvent(subscriptionBody({}, { status: "deleted" }))).toBe("bad-body");
  });
});

describe("createPaddlePortalSession", () => {
  const options = {
    environment: "sandbox" as const,
    apiKey: "pdl_sdbx_apikey_test",
    customerId: "ctm_1",
    subscriptionId: "sub_1",
  };

  it("posts to the sandbox API with the key and returns the portal links", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return Response.json(
        {
          data: {
            urls: {
              general: { overview: "https://sandbox-customer-portal.paddle.com/cpl_1?token=t" },
              subscriptions: [
                {
                  id: "sub_1",
                  cancel_subscription: "https://sandbox-customer-portal.paddle.com/cancel?token=t",
                  update_subscription_payment_method:
                    "https://sandbox-customer-portal.paddle.com/pay?token=t",
                },
              ],
            },
          },
        },
        { status: 201 },
      );
    }) as unknown as typeof fetch;
    const links = await createPaddlePortalSession(options, fake);
    expect(seen?.url).toBe("https://sandbox-api.paddle.com/customers/ctm_1/portal-sessions");
    expect(new Headers(seen?.init.headers).get("authorization")).toBe(
      "Bearer pdl_sdbx_apikey_test",
    );
    expect(JSON.parse(String(seen?.init.body))).toEqual({ subscription_ids: ["sub_1"] });
    expect(links).toEqual({
      overview: "https://sandbox-customer-portal.paddle.com/cpl_1?token=t",
      cancel: "https://sandbox-customer-portal.paddle.com/cancel?token=t",
      updatePaymentMethod: "https://sandbox-customer-portal.paddle.com/pay?token=t",
    });
  });

  it("uses the live API in production and throws on an error status", async () => {
    let url = "";
    const fake = (async (u: string) => {
      url = u;
      return new Response("{}", { status: 403 });
    }) as unknown as typeof fetch;
    await expect(
      createPaddlePortalSession({ ...options, environment: "production" }, fake),
    ).rejects.toBeInstanceOf(PaddleApiError);
    expect(url.startsWith("https://api.paddle.com/")).toBe(true);
  });
});

/** A fake fetch that answers each call in turn and records what was asked. */
const scripted = (...answers: Response[]) => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const answer = answers.shift();
    if (!answer) throw new Error("unexpected call");
    return answer;
  }) as unknown as typeof fetch;
  return { calls, fake };
};

describe("Paddle customers", () => {
  const options = { environment: "sandbox" as const, apiKey: "pdl_sdbx_apikey_test" };
  const conflict = () =>
    Response.json({ error: { code: "customer_already_exists" } }, { status: 409 });

  it("finds a customer by email, or nobody", async () => {
    const { calls, fake } = scripted(
      Response.json({ data: [{ id: "ctm_1", email: "A+b@Example.com" }] }),
      Response.json({ data: [] }),
    );
    const email = "a+b@example.com";
    expect(await findPaddleCustomer({ ...options, email }, fake)).toBe("ctm_1");
    expect(await findPaddleCustomer({ ...options, email }, fake)).toBeNull();
    expect(calls[0]).toEqual({
      url: "https://sandbox-api.paddle.com/customers?email=a%2Bb%40example.com",
      method: "GET",
      body: undefined,
    });
  });

  it("takes only a customer with the address asked for", async () => {
    const other = { id: "ctm_2", email: "b@example.com" };
    const { fake } = scripted(
      Response.json({ data: [other] }),
      Response.json({ data: [other, { id: "ctm_1", email: "a@example.com" }] }),
    );
    const find = () => findPaddleCustomer({ ...options, email: "a@example.com" }, fake);
    await expect(find()).rejects.toMatchObject({ name: "PaddleApiError", reason: "body" });
    expect(await find()).toBe("ctm_1");
  });

  it("asks only for a customer's payments, not for checkouts it never finished", async () => {
    const { calls, fake } = scripted(
      Response.json({ data: [{ id: "txn_1" }] }),
      Response.json({ data: [] }),
    );
    const check = () => paddleCustomerHasPayments({ ...options, customerId: "ctm_1" }, fake);
    expect(await check()).toBe(true);
    expect(await check()).toBe(false);
    expect(calls[0]).toEqual({
      url: "https://sandbox-api.paddle.com/transactions?customer_id=ctm_1&status=billed,paid,completed,past_due&per_page=1",
      method: "GET",
      body: undefined,
    });
  });

  it("creates a customer, and names the conflict when the address has one", async () => {
    const { calls, fake } = scripted(
      Response.json({ data: { id: "ctm_new" } }, { status: 201 }),
      conflict(),
    );
    const email = "a@example.com";
    expect(await createPaddleCustomer({ ...options, email }, fake)).toBe("ctm_new");
    expect(calls[0]).toEqual({
      url: "https://sandbox-api.paddle.com/customers",
      method: "POST",
      body: { email },
    });
    await expect(createPaddleCustomer({ ...options, email }, fake)).rejects.toMatchObject({
      status: 409,
      code: "customer_already_exists",
    });
  });

  it("changes only a customer's email, and names the conflict when another has it", async () => {
    const { calls, fake } = scripted(Response.json({ data: { id: "ctm_1" } }), conflict());
    const change = { ...options, customerId: "ctm_1", email: "new@example.com" };
    await updatePaddleCustomerEmail(change, fake);
    expect(calls).toEqual([
      {
        url: "https://sandbox-api.paddle.com/customers/ctm_1",
        method: "PATCH",
        body: { email: "new@example.com" },
      },
    ]);
    await expect(updatePaddleCustomerEmail(change, fake)).rejects.toMatchObject({
      code: "customer_already_exists",
    });
  });
});

describe("createPaddleCheckoutTransaction", () => {
  const options = {
    environment: "sandbox" as const,
    apiKey: "pdl_sdbx_apikey_test",
    priceId: "pri_month",
    customerId: "ctm_1",
    customData: { workspaceId: "org_1", userId: "user_1" },
  };

  it("creates the transaction with our price, customer and custom data", async () => {
    const { calls, fake } = scripted(
      Response.json({ data: { id: "txn_1", status: "draft" } }, { status: 201 }),
    );
    expect(await createPaddleCheckoutTransaction(options, fake)).toBe("txn_1");
    expect(calls).toEqual([
      {
        url: "https://sandbox-api.paddle.com/transactions",
        method: "POST",
        body: {
          items: [{ price_id: "pri_month", quantity: 1 }],
          customer_id: "ctm_1",
          custom_data: { workspaceId: "org_1", userId: "user_1" },
        },
      },
    ]);
  });

  it("throws on an error status", async () => {
    const failing = scripted(new Response("{}", { status: 500 }));
    await expect(createPaddleCheckoutTransaction(options, failing.fake)).rejects.toBeInstanceOf(
      PaddleApiError,
    );
  });
});

describe("Paddle error codes", () => {
  // Paddle's error body: https://developer.paddle.com/api-reference/about/errors
  const errorBody = (code: unknown) => ({
    error: {
      type: "request_error",
      code,
      detail: "Cannot create a transaction for ctm_01h for a@example.com",
      documentation_url: "https://developer.paddle.com/errors/x",
    },
    meta: { request_id: "9346b365-4cad-43a6-b7c1-48ff6a1c7836" },
  });

  it("keeps the code from the error body on the thrown error", async () => {
    const { fake } = scripted(
      Response.json(errorBody("transaction_default_checkout_url_not_set"), { status: 400 }),
    );
    const error = await createPaddleCheckoutTransaction(
      {
        environment: "sandbox",
        apiKey: "k",
        priceId: "pri_m",
        customerId: "ctm_1",
        customData: { workspaceId: "org_1", userId: "user_1" },
      },
      fake,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaddleApiError);
    expect(error).toMatchObject({ status: 400, code: "transaction_default_checkout_url_not_set" });
    expect(String((error as Error).message)).not.toContain("a@example.com");
  });

  it("is null without a code, and maps any code not on the list to other", async () => {
    const { fake } = scripted(new Response("<html>Bad gateway</html>", { status: 502 }));
    await expect(
      cancelPaddleSubscription({ environment: "sandbox", apiKey: "k", subscriptionId: "s" }, fake),
    ).rejects.toMatchObject({ status: 502, code: null });
    for (const body of [
      null,
      "text",
      {},
      { error: null },
      { error: "not_found" },
      errorBody(null),
    ]) {
      expect(paddleErrorCode(body), JSON.stringify(body)).toBeNull();
    }
    for (const code of [
      42,
      "Not found: sub_1",
      "a@example.com",
      "x".repeat(81),
      "some_new_paddle_code",
      "constructor",
    ]) {
      expect(paddleErrorCode(errorBody(code)), String(code)).toBe("other");
    }
    for (const code of PADDLE_ERROR_CODES) expect(paddleErrorCode(errorBody(code))).toBe(code);
  });
});

describe("cancelPaddleSubscription", () => {
  it("cancels immediately", async () => {
    const { calls, fake } = scripted(Response.json({ data: { id: "sub_1", status: "canceled" } }));
    await cancelPaddleSubscription(
      { environment: "production", apiKey: "k", subscriptionId: "sub_1" },
      fake,
    );
    expect(calls).toEqual([
      {
        url: "https://api.paddle.com/subscriptions/sub_1/cancel",
        method: "POST",
        body: { effective_from: "immediately" },
      },
    ]);
  });
});
