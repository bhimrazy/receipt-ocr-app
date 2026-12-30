import "server-only";
import { NewsletterGateway, type NewsletterList } from "@receipt-ocr/core";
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
import {
  emailContext,
  emailEnv,
  newsletterEnv,
  newsletterListEnabled,
  newsletterSecrets,
} from "./env";

const contactList = (list: NewsletterList) => ({
  apiKey: emailEnv.resendApiKey,
  segmentId: list === "on_device" ? newsletterEnv.onDeviceSegmentId : newsletterEnv.segmentId,
  // The on-device list must not flip the contact-wide flag that product updates rely on.
  optOutProperty: list === "on_device" ? "on_device_opt_out" : undefined,
});

/** A visitor to the public form waits on this send, after the opt-out lookup. */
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
  get appUrl() {
    return emailContext.appUrl;
  },
  enabled: (list) => newsletterListEnabled(list),
  sendConfirmation: ({ list, to, confirmUrl, unsubscribeUrl, expiresInSeconds, idempotencyKey }) =>
    Effect.promise(async () => {
      // Loaded on first send, as in `WelcomeMailerLive`: the runtime imports this file.
      const { mailer } = await import("./mailer");
      const result = await sendEmail(mailer, {
        to,
        timeoutMs: CONFIRM_SEND_TIMEOUT_MS,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...confirmEmail[list](emailContext, {
          url: confirmUrl,
          unsubscribeUrl,
          expiresInSeconds,
        }),
      });
      if (result.delivered) return "ok" as const;
      if (result.errorName === "invalid_idempotent_request") return "conflict" as const;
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
