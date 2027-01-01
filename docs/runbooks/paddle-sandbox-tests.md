# Paddle sandbox tests

Manual checks of how the app applies Paddle's billing events, run in the Paddle **sandbox** against a deploy whose
webhook destination points at it. How billing works is in [the billing flow](../architecture/flows/billing.md); the
checkout walkthrough with the error table is [testing-payments.md](../testing-payments.md).

Run them:

- before switching Paddle to live ([§10c](../production-environment.md#10c-switch-from-sandbox-to-live));
- after any change to `packages/core/src/billing` or the webhook route;
- after changing which events the destination sends ([§10a](../production-environment.md#10a-webhook-destination)).

## Prerequisites

- The sandbox account set up as in [§10](../production-environment.md#10-payments-paddle), with its webhook destination
  on the deploy under test, and a platform admin account there that owns a workspace on Free.
- Read-only access to that deploy's database, for the checks below.
- Test cards: `4242 4242 4242 4242` with any name, any future expiry and CVC `100` (succeeds);
  `4000 0000 0000 0002` (declined); `4000 0038 0000 0446` (asks for 3-D Secure).

Paddle refuses subscription changes within 30 minutes of the next billing date and while the subscription is
`past_due`, and every recurring item on a subscription must share one billing interval: replace the price rather than
adding a second one.

## Checkout and refund

- [ ] **Checkout.** Settings → Billing → Upgrade, monthly, card `4242…`. The workspace turns Pro within seconds.
- [ ] **Declined card.** Retry a checkout in another workspace with `4000 0000 0000 0002`: Paddle shows the decline and
      the workspace stays Free.
- [ ] **3-D Secure.** Same with `4000 0038 0000 0446`: complete the challenge and the workspace turns Pro.
- [ ] **Cancel from the app.** Billing → Cancel subscription (Paddle's portal). The page says Pro lasts until the period
      end; the row has `cancel_at_period_end = true`.
- [ ] **Full refund.** Paddle → Transactions → the checkout transaction → Refund, full. The workspace drops to Free at
      once and the subscription turns `canceled` shortly after.

## Email change

Needs two test accounts whose inboxes you can open, A and B, and a spare address for A. Not run yet: note the result of
each step here.

- [ ] **The customer follows the account.** A subscribes, then changes the account's email to the spare address (both
      links). In Admin → Jobs `billing.customer_email` is `succeeded`, and in Paddle → Customers the same customer id has
      the spare address. Billing → Manage still opens A's portal. Note whether past invoices show the old or the new
      address, and that a sign-in to Paddle's portal by email works with the new one only.
- [ ] **The next account at that address gets its own.** B takes A's old address (sign up with it) and subscribes. Paddle
      shows a new customer, and B's portal lists only B's invoices.
- [ ] **A customer that didn't follow moves at checkout.** In Paddle, set A's customer back to A's old address by hand
      (change B's customer first, Paddle allows one per address), then start a checkout from a new account at that
      address. A's customer moves to A's current address and the checkout opens.
- [ ] **A used address is refused.** In Paddle, try to change a customer's email to another customer's, and to an archived
      one's. Both should be refused with `customer_already_exists` (HTTP 409); the code relies on it.
- [ ] **An unfinished or declined checkout doesn't count as a payment.** Open a checkout, try the declined card
      `4000 0000 0000 0002` and close it. In Paddle the transaction should be `draft` or `ready`, not `past_due`: a
      customer we have no record of is refused (`has_payments`) when it has a `billed`, `paid`, `completed` or `past_due`
      one.
- [ ] **A deleted account's address works again.** Cancel and delete A's account, sign up again with the same address and
      subscribe. The checkout opens, Paddle shows the same customer id, and the new account's portal opens with the
      earlier invoices too.
- [ ] **Paddle's own portal signs in by the customer's address. Run before live:** letting a deleted account's customer be
      used again relies on it. Open the customer portal's sign-in page (not from the app), enter the customer's email
      and use the emailed link: it shows that customer's invoices. Sandbox emails go only to addresses on the account's
      domain; others are forwarded to the account email.

## Subscription changes from the dashboard

Start from an active monthly subscription. If its cancel is scheduled, step 1 removes it. Each step's events and the
outcome the app should record:

| Step                                                                                                                                                                | Paddle sends                                                                                                                                                                                                                                     | The app records                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Paddle → Customers → the customer → the subscription → **Don't cancel**                                                                                          | `subscription.updated` with `scheduled_change: null`                                                                                                                                                                                             | `applied`; `cancel_at_period_end = false`; still Pro                                                                                                                                                                     |
| 2. **Edit subscription** → replace the monthly price with the yearly one → turn on **Charge for what's remaining of the current billing period?** → Continue → Save | `subscription.updated` with a new yearly period from now; `transaction.completed`, origin `subscription_update`, billing period the new year, two items: the yearly price unprorated and the monthly price at quantity −1, prorated (the credit) | Both `applied`. The row is yearly, and `paid_transaction_id` is this transaction with `paid_period_start` the new period's start: it paid a full price for a new period, so refunding it in full ends Pro                |
| 3. **Change next billing date** → a later date, Billing date **Now** → Save                                                                                         | `subscription.updated` with the period end moved; `transaction.completed`, origin `subscription_update`, billing period from the unchanged start to the new end, one item, prorated over the added days                                          | `subscription.updated` `applied`: `current_period_end` is the new date and Pro lasts until then. `transaction.completed` `ignored`: only prorated items, so `paid_transaction_id` and `paid_period_start` stay at step 2 |
| 4. **Cancel subscription** → confirm                                                                                                                                | `subscription.updated` and `subscription.canceled`, status `canceled`, no period; a `transaction.canceled` for an unpaid card-check transaction (not subscribed, answered 200 and dropped)                                                       | Both `applied`; status `canceled`, `cancel_at_period_end = false`: **Pro ends at once**                                                                                                                                  |

The dashboard's Cancel subscription cancels **immediately**, with no refund of the time left. A customer cancelling from
the app's Billing page (Paddle's portal) cancels at the period end instead.

Whether a `subscription_update` transaction pays a new period comes from its items: a recurring item with a positive
quantity and no `proration` means it does, if its period also starts after the recorded one; only prorated items means
it doesn't. The rule is in `paysPeriod` and `paysNewerPeriod` (`packages/core/src/billing/entitlement.ts`).

## Still to run before live

These haven't been captured yet. Run each, read the events back, and add the outcome to the table above (or fix the
code first if it's wrong):

| Change                                                                                                          | What to check                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Yearly → monthly**, proration on                                                                              | The credit for the unused year is larger than the monthly charge. Does a `transaction.completed` arrive at all, with a zero or credited total? If it does, it has a full-price monthly item and a later start, so it becomes `paid_transaction_id`: confirm that is what refunds should follow |
| **Interval change with "Charge for what's remaining" off**                                                      | Whether Paddle bills the new price now, at the next billing date, or not at all, which transaction (if any) arrives, and whether `paid_transaction_id` still points at a payment for the current period                                                                                        |
| **Pause, then resume**                                                                                          | `subscription.paused` ends Pro; on resume, which events arrive, whether a transaction bills a new period, and that the row is `active` with Pro back                                                                                                                                           |
| **Monthly → yearly over the API** (`PATCH /subscriptions/{id}`, `proration_billing_mode: prorated_immediately`) | Paddle's docs say the period start is kept, while the dashboard capture above restarted it. If the start stays, the transaction's start isn't later than the recorded one and the yearly payment would be `ignored`: check `paid_transaction_id` afterwards                                    |

## Checking the outcomes

Read the events back, newest first (read-only, on the deploy's database):

```sql
select received_at, event_type, outcome,
  payload->'transaction'->>'origin' as origin,
  payload->'transaction'->'lines' as lines,
  payload->'subscription'->>'status' as status,
  payload->'subscription'->>'currentPeriodEnd' as period_end
from billing_events
where provider = 'paddle' and received_at > now() - interval '1 hour'
order by received_at desc;
```

Then the subscription row: `status`, `billing_interval`, `current_period_end`, `cancel_at_period_end`,
`paid_transaction_id`, `paid_period_start` and `revoked_at` in `billing_subscriptions`. The `billing.apply_event` jobs in
Admin → Jobs should all be `succeeded`.

Keep raw payloads out of the repository: they name customers, addresses and cards. A fixture for a test keeps only the
fields the code reads, with placeholder ids, like `packages/core/tests/billing/fixtures/`.
