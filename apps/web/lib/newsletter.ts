import "server-only";
import { NewsletterGateway, startNewsletterOptIn, type NewsletterList } from "@receipt-ocr/core";
import {
  contactOptedOut,
  newsletterConfirmEmail,
  onDeviceConfirmEmail,
  sendEmail,
  subscribeContact,
  unsubscribeContact,
  type ContactResult,
} from "@receipt-ocr/email";
import { Effect, Layer } from "effect";
import { emailContext, emailEnv, newsletterEnabled, newsletterEnv, newsletterSecrets } from "./env";
import { errorFields, logger } from "./log";
import { mailer } from "./mailer";
import { runtime } from "./runtime";

const contactList = (list: NewsletterList) => ({
  apiKey: emailEnv.resendApiKey,
  segmentId: list === "on_device" ? newsletterEnv.onDeviceSegmentId : newsletterEnv.segmentId,
  // The on-device list must not flip the contact-wide flag that product updates rely on.
  optOutProperty: list === "on_device" ? "on_device_opt_out" : undefined,
});

/** The visitor waits on this send, after the opt-out lookup. */
const CONFIRM_SEND_TIMEOUT_MS = 5_000;

const confirmEmail = { product_updates: newsletterConfirmEmail, on_device: onDeviceConfirmEmail };

const outcome = (result: ContactResult) => (result.ok ? ("ok" as const) : result.reason);

/**
 * Wires the newsletter service to Resend: the confirmation mail goes through the shared mailer,
 * contacts through each list's segment. Secrets are read per call; without one the service
 * refuses to sign or verify.
 */
export const NewsletterGatewayLive = Layer.succeed(NewsletterGateway, {
  get secrets() {
    return newsletterSecrets();
  },
  appUrl: emailContext.appUrl,
  sendConfirmation: ({ list, to, confirmUrl, unsubscribeUrl, expiresInSeconds }) =>
    Effect.promise(async () => {
      const result = await sendEmail(mailer, {
        to,
        timeoutMs: CONFIRM_SEND_TIMEOUT_MS,
        ...confirmEmail[list](emailContext, {
          url: confirmUrl,
          unsubscribeUrl,
          expiresInSeconds,
        }),
      });
      if (result.delivered) return "ok" as const;
      return result.reason;
    }),
  checkOptOut: (email, list) =>
    Effect.promise(async () => {
      const result = await contactOptedOut(contactList(list), email);
      return result.ok && result.optedOut ? ("opted_out" as const) : outcome(result);
    }),
  subscribe: (email, list) =>
    Effect.promise(async () => {
      const result = await subscribeContact(contactList(list), email);
      return result.ok ? ("ok" as const) : result.reason;
    }),
  unsubscribe: (email, list) =>
    Effect.promise(async () => outcome(await unsubscribeContact(contactList(list), email))),
});

/** Whether a Better Auth sign-up body carries the ticked "product updates" box. */
export const wantsProductUpdates = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  (body as { newsletter?: unknown }).newsletter === true;

/**
 * Starts the double opt-in for an address that ticked the sign-up box. The account's own
 * verification does not count as consent to this list, so the same confirmation mail goes out.
 * Never throws: a failure here must not fail the sign-up.
 */
export async function requestProductUpdates(email: string): Promise<void> {
  if (!newsletterEnabled) return;
  try {
    const result = await runtime.runPromise(
      startNewsletterOptIn(email).pipe(Effect.provide(NewsletterGatewayLive)),
    );
    logger.info({
      event: "newsletter.sign_up_opt_in",
      unit: "log",
      newsletter: result === "sent" ? "confirm_sent" : result,
    });
  } catch (error) {
    logger.error({
      event: "newsletter.sign_up_opt_in_failed",
      unit: "log",
      error: errorFields(error),
    });
  }
}
