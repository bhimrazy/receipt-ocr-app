import type { ExtractionUsage, OcrFailureKind } from "@receipt-ocr/ai";
import { Data } from "effect";

const causes = new WeakMap<object, unknown>();

/**
 * `Data.TaggedError` for an error with a `cause`: code can read the cause, but printing the error
 * doesn't show it. A driver's or provider's message holds query values and receipt text, and Node,
 * Bun and Next print an uncaught error with its `cause`. Bun skips custom inspectors there, so the
 * cause is kept off the object. `Cause.pretty` and `String(cause)` still show it: never print those.
 */
export const TaggedErrorWithCause = <Tag extends string>(tag: Tag) => {
  const Tagged = Data.TaggedError(tag) as unknown as new (fields: object) => Error;
  class Base extends Tagged {
    constructor({ cause, ...fields }: { readonly cause?: unknown }) {
      super(fields);
      causes.set(this, cause);
    }
  }
  Object.defineProperty(Base.prototype, "cause", {
    get(this: object) {
      return causes.get(this);
    },
  });
  return Base as unknown as ReturnType<typeof Data.TaggedError<Tag>>;
};

/** Bad input from the caller: wrong file type, too large, malformed fields. */
export class InvalidInput extends Data.TaggedError("InvalidInput")<{
  readonly message: string;
}> {}

export class NotFound extends Data.TaggedError("NotFound")<{
  readonly message: string;
}> {}

/** The caller is in the workspace but their role doesn't allow this action. */
export class Forbidden extends Data.TaggedError("Forbidden")<{
  readonly message: string;
}> {}

/** The action needs a recent "Confirm it's you"; the browser asks for it on this `code` and tries again. */
export class StepUpRequired extends Data.TaggedError("StepUpRequired")<{
  readonly message: string;
}> {
  readonly code = "STEP_UP_REQUIRED";
}

/** The receipt is not in a state that allows the action (e.g. retrying a completed one). */
export class Conflict extends Data.TaggedError("Conflict")<{
  readonly message: string;
  /** `changed`: someone saved it after the caller loaded it, so loading it again helps. */
  readonly kind?: "changed";
}> {}

export class QuotaExceeded extends Data.TaggedError("QuotaExceeded")<{
  readonly message: string;
  /** Unset when waiting won't help (storage is full). */
  readonly retryAfterSeconds?: number;
  /**
   * The limit hit (`error.kind` on the wide event): the per-minute burst, the day, the month,
   * the plan's platform pool, the service cap, or the workspace's storage.
   */
  readonly kind?: "minute" | "day" | "month" | "pool" | "global" | "storage";
  /** With `kind: "storage"`: nothing more fits, rather than only this file. */
  readonly storageFull?: boolean;
}> {}

/** A dependency is not configured (missing env), so this feature is off. */
export class NotConfigured extends TaggedErrorWithCause("NotConfigured")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class DbError extends TaggedErrorWithCause("DbError")<{
  readonly message: string;
  readonly cause?: unknown;
  /**
   * The transaction's statements all ran and it failed while committing, so it
   * may have committed. Set only by writes that track it (`ReceiptRepo.insert`).
   */
  readonly atCommit?: boolean;
}> {}

/** The billing provider's API failed or answered with something we can't read. */
export class BillingProviderError extends TaggedErrorWithCause("BillingProviderError")<{
  readonly message: string;
  /** Why the provider call failed, safe to log: `http-<status>`, `bad-response`, `network` or `timeout`. */
  readonly kind?: string;
  /** The provider's error code from a closed set (Paddle: `PADDLE_ERROR_CODES` or `other`), safe to log. */
  readonly providerCode?: string;
  readonly cause?: unknown;
}> {}

export class StorageError extends TaggedErrorWithCause("StorageError")<{
  readonly message: string;
  readonly cause?: unknown;
  /** `not-found`: the key doesn't exist, so a retry can't succeed. Unset for every other failure. */
  readonly kind?: "not-found";
}> {}

/** One model call in the OCR chain: logged on the wide event and written to `ocr_calls`. */
export type OcrAttempt = {
  model: string;
  /** Position in the chain: 0 = primary. */
  step: number;
  kind: OcrFailureKind | "ok";
  ms: number;
  /** Null when the provider reported none (timeout, API error). */
  usage: ExtractionUsage | null;
  /** How long a rate-limited provider asked us to wait (its `Retry-After`). */
  retryAfterMs?: number;
  /** Skipped before any request (the model can't take this file): free, and not a model call. */
  skipped?: true;
  /** The AI SDK finish reason of a reply that ended unfinished (`length`, `content-filter`, ...). */
  stopReason?: string;
};

export class OcrError extends TaggedErrorWithCause("OcrError")<{
  readonly message: string;
  /** Why the last model tried failed. */
  readonly kind: OcrFailureKind;
  readonly attempts: readonly OcrAttempt[];
  readonly cause?: unknown;
  /** Steps were left out for a provider cooling down after a 429; the earliest that one ends. */
  readonly coolingUntil?: Date;
}> {}

/** Every model in the chain belongs to a provider that is cooling down after a 429. */
export class ProvidersCooling extends Data.TaggedError("ProvidersCooling")<{
  readonly message: string;
  /** When the first of them may be called again. */
  readonly until: Date;
}> {}

export type AppError =
  | InvalidInput
  | NotFound
  | Forbidden
  | StepUpRequired
  | Conflict
  | QuotaExceeded
  | NotConfigured
  | DbError
  | StorageError
  | BillingProviderError
  | OcrError;
