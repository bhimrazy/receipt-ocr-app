import { CONFIRM_DELETE_OVER, CONFIRM_DELETES_PER_DAY } from "@receipt-ocr/core/bulk-limits";
import type { ApiResult } from "@/lib/api-request";
import { needsStepUp, withStepUp } from "./step-up";

/** Why a delete of `n` receipts asks, and that passing the check deletes them. */
function reason(n: number) {
  if (n > CONFIRM_DELETE_OVER) {
    return `We check it's you before deleting ${n.toLocaleString("en")} receipts. They're deleted as soon as you confirm.`;
  }
  const these = n === 1 ? "This receipt is" : `These ${n} receipts are`;
  return `You're about to pass ${CONFIRM_DELETES_PER_DAY} deleted receipts in a day, so we check it's you. ${these} deleted as soon as you confirm.`;
}

/** Sends a delete of `n` receipts, showing "Confirm it's you" when the server asks for it. */
export async function deleteWithCheck<T>(
  n: number,
  send: () => Promise<ApiResult<T>>,
): Promise<ApiResult<T>> {
  const result = await withStepUp(send, "receipts.delete_all", reason(n));
  return !result.ok && needsStepUp(result)
    ? { ...result, error: `Nothing was deleted. ${result.error}` }
    : result;
}
