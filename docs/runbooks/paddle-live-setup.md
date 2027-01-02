# Set up the live Paddle account

Step by step, in the Paddle dashboard. It gets the live account approved and ready; **customers can't be charged until
part 4**, which comes later. Every setting's reason is in [section 10](../production-environment.md#10-payments-paddle).

Check the pill at the top of the dashboard says **You're in Live** before each part. The sandbox is a separate account
and shares nothing with it.

Paddle's **Get started** page also lists tasks for writing the integration (pricing page, checkout, fulfillment). The
app already does those, so skip them, and skip the box that recommends the sandbox first. Only **Create your catalog**
(part 1) and **Verify your account** (part 2) are needed here.

## Part 1. Product, prices and tax

Do this first: the website review compares the prices on the site with the catalog.

- [ ] **Product.** Catalog → Products → **New product**.
  - Product name: `ReceiptOCR Pro`
  - Tax category: **SaaS**
  - Description: `Reads receipt photos and PDFs into data you can check, edit and export as a spreadsheet.`
  - **Save**
- [ ] **Monthly price.** Open the product → Prices → **New price**.
  - Base price `9.00` USD, billing period **monthly**, no trial
  - Name `Pro monthly`, description `Pro plan, billed monthly`
  - Tax: the **account default** option
  - Quantity limits, if the form shows them: minimum 1, maximum 1
  - **Save**
- [ ] **Yearly price.** The same, with `90.00` USD, billing period **yearly**, name `Pro yearly` and description
      `Pro plan, billed yearly`.
- [ ] **Sales tax.** My account → Settings → Sales tax → prices **exclusive** of tax. The site says "plus sales tax or
      VAT", which is only true with this setting.
- [ ] **Currency.** My account → Settings → Currencies: balance currency **USD**, automatic conversion **off**.

## Part 2. Verification and payouts

Only the account owner can do this part: it asks for personal and bank details.

- [ ] **Account details.** Get started → **Verify your account**. Use your legal name exactly as on your ID, and choose
      individual or sole trader if there is no registered company. Website: `https://receipt-ocr.bhimraj.com.np`.
  - If it asks what you sell:
    `A web app that turns receipt photos and PDFs into data to check and export. $9 a month or $90 a year.`
- [ ] **Identity check**, if asked: a government ID, perhaps proof of address and a short face video.
- [ ] **Website.** My account → Settings → Website approval: `receipt-ocr.bhimraj.com.np` should be listed. Submit it
      **once**. If Paddle refuses it, read the reason and fix everything before sending it again.
- [ ] **Payouts.** Business account → Payouts → Payout settings: add a bank account or Payoneer, in the same name as
      the Paddle account. Paddle charges $15 for each international transfer, so raise the payout threshold to about
      $500 when using a bank.
- [ ] **Answer Paddle's emails quickly.** Not replying is one of its reasons for refusing an account.

Account checks are often quick; a manual website review takes about 5 to 7 business days.

## Part 3. After the website is approved

- [ ] **Default payment link.** Checkout → Checkout settings → Default payment link:
      `https://receipt-ocr.bhimraj.com.np/pay`. Live checkouts fail without it, and Paddle rejects it before approval.
- [ ] **Payment methods.** Same page: card is always on; turn on PayPal, Apple Pay and Google Pay if wanted. Apple Pay
      also needs the domain verified under Website approval.
- [ ] **Failed renewals.** Retain → Payment recovery: a **30-day** window, then **cancel** the subscription. Pro's own
      grace period is 30 days, so the two must match.

## Part 4. Switch the site to live (later)

Don't create a live API key or webhook, and leave the `PADDLE_*` values in Vercel alone, until:

- [x] the planned billing follow-up is merged ([#464](https://github.com/bhimrazy/receipt-ocr-app/pull/464));
- [ ] the [sandbox tests](paddle-sandbox-tests.md) pass.

Then follow [section 10c](../production-environment.md#10c-switch-from-sandbox-to-live) from step 5.
