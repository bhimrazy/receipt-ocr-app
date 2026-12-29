import "server-only";
import { SupportNotifyMailer } from "@receipt-ocr/core";
import { sendEmail, type SendEmailInput } from "@receipt-ocr/email";
import { Effect, Layer } from "effect";
import { contactEmail } from "./contact-mail";
import { emailContext, isProduction, supportEmail } from "./env";
import { ocrAlertEmail } from "./ocr-alert";

/**
 * As in `WelcomeMailerLive`, a template that won't render is "rejected" (no retry) and a send error
 * is "failed" (retried). In production a missing SUPPORT_EMAIL is "failed" too, so the job ends dead
 * and visible.
 */
const mailSupport = (jobId: string, content: (to: string) => SendEmailInput) => {
  if (!supportEmail)
    return Effect.succeed(isProduction ? ("failed" as const) : ("not_configured" as const));
  const to = supportEmail;
  return Effect.try(() => content(to)).pipe(
    Effect.flatMap((mail) =>
      Effect.tryPromise(async () => {
        const { mailer } = await import("./mailer");
        const result = await sendEmail(mailer, { ...mail, idempotencyKey: `job:${jobId}` });
        if (result.delivered) return "delivered" as const;
        return result.reason === "not_configured"
          ? ("not_configured" as const)
          : ("failed" as const);
      }).pipe(Effect.orElseSucceed(() => "failed" as const)),
    ),
    Effect.orElseSucceed(() => "rejected" as const),
  );
};

/** Tells SUPPORT_EMAIL a support message was stored, or that the first OCR model keeps failing. */
export const SupportNotifyMailerLive = Layer.succeed(SupportNotifyMailer, {
  send: ({ name, email, kind, messageId, jobId }) =>
    mailSupport(jobId, (to) =>
      contactEmail(emailContext, { to, name, from: email, kind, messageId }),
    ),
  sendOcrAlert: ({ jobId, ...failure }) =>
    mailSupport(jobId, (to) => ocrAlertEmail(emailContext, { ...failure, to })),
});
