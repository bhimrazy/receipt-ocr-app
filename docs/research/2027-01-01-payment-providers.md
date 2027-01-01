# Payment providers, checked again

Date: 2027-01-01. Follows the [comparison of 2026-11-07](../archive/plans/2026-11-07-payments.md). Question: is Paddle
still the right merchant of record for an individual seller in Nepal with a $9 a month or $90 a year plan?

**Answer: yes, keep Paddle and apply now. Dodo Payments stays the fallback, then Creem.** Nothing found beats Paddle on
track record and price together, and the integration is already built.

Marks: **C** confirmed on the provider's own page, **R** reported by others, **U** unknown.

## What a sale costs

An international card on a subscription, before tax and payout fees.

| Provider      | Seller in Nepal                            | On $9         | On $90       | Payout                                                                   |
| ------------- | ------------------------------------------ | ------------- | ------------ | ------------------------------------------------------------------------ |
| Paddle        | Not on the unsupported list (C)            | $0.95 (10.6%) | $5.00 (5.6%) | Monthly, from $100; $15 per international transfer, or Payoneer (C)      |
| Dodo Payments | Listed (C)                                 | $0.94 (10.4%) | $5.80 (6.4%) | Twice a month, $100 (can be $50); $5 under $1,000, plus bank charges (C) |
| Creem         | Listed, with a bank-partner limit (C)      | $0.75 (8.3%)  | $3.91 (4.3%) | Twice a month, from $50; $7 or 1%; 7 to 12 day hold (C)                  |
| Freemius      | On the payout list (C)                     | $1.58 (17.6%) | $8.63 (9.6%) | Monthly, about two months after the sale (C)                             |
| Whop          | On the payout list (C); covers tax in part | $0.90 (10.0%) | $6.33 (7.0%) | From $10; $23 by wire (C)                                                |

Not usable: Stripe and Stripe Managed Payments (no Nepal), Polar (no payout to Nepal), Lemon Squeezy (closed to new
sellers, shuts down 2027-03-31), PayPal and Gumroad (no way to receive in Nepal, R).

## Changed since November

- **Lemon Squeezy is shutting down** (C).
- **Paddle's seller agreement** has a new version from 2027-01-03, mainly on suspension, holds and credit pricing. The
  fees we use are the same (C).
- **Paddle's Payment Recovery is on by default** since 2026-12-11: up to 7 retries, then cancellation within 30 days
  (C). Our grace is 30 days too; check the setting in the live account.
- **Corrections to the November notes:** Paddle does charge $15 for an international transfer, up to $20 for a
  chargeback and up to 1.5% for converting a payout (C). Its developer page that names Nepal is about buyers; seller
  support rests on Nepal not being on the unsupported list.

## Risks with Paddle

- **Held money.** After an account is closed, Paddle can keep funds for six months or until the last subscription ends,
  whichever is later (C). Dodo and Whop have similar terms or complaints, so switching doesn't remove this.
- **Approval.** Its policy doesn't ban AI or receipt reading (C), but some sellers report extra questions and a closure
  after repeated website submissions (R). Get the site right before submitting, and answer truthfully.
- No public case was found of a seller in Nepal being approved and paid, or refused (U).

## Ask Paddle before relying on it

1. Is receipt data extraction sold by an individual in Nepal acceptable?
2. Which identity and address documents from Nepal do you accept?
3. Is there a reserve or a hold on a new seller's first payout?
4. Is the 5% charged on the total including tax?
5. Is there a lower rate for a $9 plan?

## When to look again

Paddle refuses or freezes the account, payouts to Nepal fail, or Stripe opens in Nepal. Stored billing events are
provider-neutral (`packages/core/src/billing/provider.ts`), so a switch means a new adapter, new checkout and portal
calls, and asking subscribers to subscribe again, not a rewrite.
