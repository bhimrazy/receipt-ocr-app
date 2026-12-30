import "server-only";
import { DbError, StepUpRequired, type AppError, type AppServices } from "@receipt-ocr/core";
import { CONFIRM_DELETE_OVER } from "@receipt-ocr/core/bulk-limits";
import { Effect } from "effect";
import { requireStepUp, StepUpRequiredError } from "./step-up-check";

const check = (session: Parameters<typeof requireStepUp>[0]) =>
  Effect.tryPromise({
    try: () => requireStepUp(session, "receipts.delete_all"),
    catch: (cause) =>
      cause instanceof StepUpRequiredError
        ? new StepUpRequired({ message: cause.message })
        : new DbError({ message: "Couldn't read the step-up check", cause }),
  });

/**
 * Runs a delete of `count` receipts, needing a recent "Confirm it's you" when that is more than
 * CONFIRM_DELETE_OVER, or when it takes the person past CONFIRM_DELETES_PER_DAY. An everyday
 * delete never reads the check: `remove(false)` fails with StepUpRequired, deleting nothing, only
 * past that total.
 */
export function confirmedDelete<A>(
  session: Parameters<typeof requireStepUp>[0],
  count: number,
  remove: (checked: boolean) => Effect.Effect<A, AppError, AppServices>,
): Effect.Effect<A, AppError, AppServices> {
  const afterCheck = Effect.zipRight(
    check(session),
    Effect.suspend(() => remove(true)),
  );
  return count > CONFIRM_DELETE_OVER
    ? afterCheck
    : remove(false).pipe(Effect.catchTag("StepUpRequired", () => afterCheck));
}
