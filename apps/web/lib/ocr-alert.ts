import type { OcrAlertPayload } from "@receipt-ocr/core";
import { ocrFailingEmail, type EmailContext, type SendEmailInput } from "@receipt-ocr/email";
import { kindLabel, modelLabel } from "@/components/admin/ops/format";
import { formatDateTime } from "@/lib/format";

/** Words for a first OCR model that keeps failing: the Operations warning and the owner's email. */

const TRY_ANOTHER = "Until it works again, put another model first in Admin, Settings.";

/** Per `ocr_calls.status`: what happened, and what to check. */
const FAILURES: Record<string, { reason: string; check: string }> = {
  "not-configured": {
    reason: "the provider refused the calls",
    check: "Check the API key, the credit balance and the key's access to this model.",
  },
  "rate-limited": {
    reason: "the provider is limiting this key",
    check: "Check the provider's quota and credit balance.",
  },
  timeout: {
    reason: "the model didn't answer in time",
    check: `Check the provider's status page and the model's time limit. ${TRY_ANOTHER}`,
  },
  "invalid-output": {
    reason: "the model's answers couldn't be used",
    check: TRY_ANOTHER,
  },
  refused: {
    reason: "the model declined to read the files",
    check: TRY_ANOTHER,
  },
};
const OTHER_FAILURE = {
  reason: "the provider returned errors or couldn't be reached",
  check:
    "Check the provider's status page, the API key, the credit balance and the key's access to this model.",
};

export type OcrFailure = Omit<OcrAlertPayload, "since"> & { since: string | Date };

export function describeOcrFailure({ model, failureKind, scans, since }: OcrFailure) {
  const { reason, check } = FAILURES[failureKind] ?? OTHER_FAILURE;
  return {
    model: modelLabel(model),
    scans: `${scans.toLocaleString("en-US")} ${scans === 1 ? "scan" : "scans"}`,
    since: formatDateTime(since) ?? "",
    failure: `${kindLabel(failureKind)} (${reason})`,
    check,
  };
}

export function ocrAlertEmail(
  ctx: EmailContext,
  input: OcrFailure & { to: string },
): SendEmailInput {
  const { model, scans, since, failure, check } = describeOcrFailure(input);
  const mail = ocrFailingEmail(ctx, {
    modelName: model,
    scanCount: scans,
    since,
    failure,
    whatToCheck: `${check} Check now in Admin, Settings, Connections tests the key and model access, not the credit balance.`,
    url: new URL("/admin/operations", ctx.appUrl).toString(),
  });
  return { to: input.to, ...mail };
}
