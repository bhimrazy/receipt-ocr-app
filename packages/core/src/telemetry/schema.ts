/**
 * The one wide-event schema, shared by every unit of work: an API request, a
 * page render, a job attempt and a queue tick each emit one JSON line built
 * from these fields (see `logger.ts`).
 *
 * The schema is also the redaction allowlist: `sanitize` keeps only the keys
 * listed here, and only values of the listed kind. Anything else is dropped
 * and its path recorded in `dropped_fields`, so a mistake shows up in the logs
 * without leaking what was dropped.
 *
 * High-cardinality ids are welcome. Content is not: no receipt text, merchant
 * names, amounts, file names, emails, tokens, error messages or URLs with a
 * query string. Errors are described by `error.type` / `error.class` /
 * `error.kind` / `error.code`, never by their message (provider and Drizzle
 * messages can embed receipt data and bound `params:`).
 *
 * Keys are snake_case and stable. For OTLP export they map onto log-record
 * attributes as they are; `service`, `version` and `env` map to the resource
 * attributes `service.name`, `service.version` and `deployment.environment.name`,
 * `level` to `SeverityText`, `timestamp` to `Timestamp` and `event` to `EventName`.
 */

/**
 * - `uuid`: a UUID (receipt, group, job and request ids).
 * - `id`: an opaque id (Better Auth user and workspace ids, worker id). No `@`, no spaces.
 * - `token`: a short code from our own vocabulary (outcome, kind, model id, plan).
 * - `route`: a route pattern or path; any query string or hash is cut off.
 * - `int` / `number` / `bool`: as named; non-finite numbers are dropped.
 * - `tokens`: a short list of tokens.
 * - `token_map`: a small map of token keys to token, number or boolean values.
 * - `number_map`: a small map of token keys to numbers (step timings, counts).
 * - `group`: a nested object with its own schema.
 * - `list`: a short list of objects with one schema.
 */
export type FieldKind =
  | "uuid"
  | "id"
  | "token"
  | "route"
  | "int"
  | "number"
  | "bool"
  | "tokens"
  | "token_map"
  | "number_map"
  | { readonly group: FieldSpec }
  | { readonly list: FieldSpec };

export type FieldSpec = { readonly [key: string]: FieldKind };

export const ERROR_FIELDS = {
  /** The typed error's tag (`DbError`, `OcrError`), or `Defect` for a bug. */
  type: "token",
  /** The class of the underlying error (`TypeError`, `PostgresError`). */
  class: "token",
  /** A short code: the OCR failure kind, the job error kind. */
  kind: "token",
  /** A driver code: a Postgres SQLSTATE (`23505`), or `query_timeout`, `connect_timeout`, `connection_lost` or `connection_closed` for the pg client's own failures. */
  code: "token",
  /** Next.js's error digest, which links a server log to the error page a user saw. */
  digest: "token",
  retryable: "bool",
} as const satisfies FieldSpec;

export const EVENT_SCHEMA = {
  /** What happened: `receipt.upload`, `page.render`, `job.attempt`, `job.tick`. */
  event: "token",
  /** The unit of work: `request`, `page`, `job_attempt`, `job_tick`, or `log` for a standalone notice. */
  unit: "token",
  /** Forces the level; otherwise `logger.emit` derives it from the outcome. */
  level: "token",
  outcome: "token",

  // Request
  request_id: "uuid",
  route: "route",
  method: "token",
  status_code: "int",
  duration_ms: "number",
  /** Next.js's route type for a failed render (`render`, `route`, `action`). */
  route_type: "token",
  /** How a page was opened, when we can tell: `pwa` for the installed app's start URL. */
  launch_source: "token",

  // Who and what
  user_id: "id",
  organization_id: "id",
  impersonated_by: "id",
  receipt_id: "uuid",
  /** A receipt group. Never its name or colour: names are user text. */
  group_id: "uuid",
  job_id: "uuid",
  /** Attempt of the job (1-based), out of `max_attempts`. */
  attempt: "int",
  max_attempts: "int",
  /** Round of the receipt: its upload or nth retry. */
  round: "int",
  worker: "id",
  /** What started the job run: `upload`, `retry`, `poll`, `drain`, `admin_rerun`. */
  trigger: "token",
  plan: "token",
  /** Upload mode: `instant` or `queued`. */
  mode: "token",
  /**
   * Upload size a reviewed photo was sent at: `compact` (labelled Compact, 600 px wide),
   * `smaller` (Small), `recommended` (Standard) or `larger` (Sharpest; also every long receipt).
   * Absent for PDFs.
   */
  size_choice: "token",
  /** How the browser encoded a reviewed photo; client-reported, checked against our own values. */
  encode: {
    group: {
      /** JPEG quality of the step that was sent (0.8, 0.72 or 0.65). */
      quality: "number",
      /** Encodes made, rescue included. */
      attempts: "int",
      /** Filter id: `original`, `enhance`, `grey` or `bw`. */
      filter: "token",
      /** Re-encoded at Compact's size because every step was over the hard cap. */
      rescued: "bool",
    },
  },
  /** What became of the detected receipt crop; client-reported, checked against our own values. */
  crop: {
    group: {
      /** `kept`, `adjusted`, `full_image`, `manual` (cropped by hand where detection found nothing) or `none`. */
      outcome: "token",
      /** Detector confidence level when the photo opened: `apply`, `suggest` or `none`. */
      level: "token",
      /** The photo was open in the review sheet, so the outcome is the user's choice and not a default. */
      seen: "bool",
      /** `camera` (in-app), `camera_app` (the phone's camera app) or `library` (picked or dropped file). */
      source: "token",
      /** The quad the photo started on: `outline` (the receipt we found) or `full` (the whole photo). Fixed by the starting rule, whatever the user then did. */
      start: "token",
      /** `model` when the corner model's agreement gate set `level`; `classical` when the classical detector alone did. */
      detector: "token",
      /** Why the model had no part: `off` (switched off), `not_loaded`, `failed`, `worker_lost` (its worker stopped answering), `crashed` (on an earlier visit), `unsupported`, `save_data` or `desktop`. Absent when it did. */
      fallback: "token",
    },
  },
  /**
   * `receipt.original`: how the browser says the kept photo was edited, checked against our own
   * values. The photo's size is in `file`. No key, file name or corners; no PII.
   */
  original: {
    group: {
      /** Clockwise degrees the receipt was turned: 0, 90, 180 or 270. */
      rotation: "int",
      /** Filter id: `original`, `enhance`, `grey` or `bw`. */
      filter: "token",
    },
  },
  /** On-device photo check from the review sheet; client-reported, checked against our own values. */
  photo_check: {
    group: {
      /** `PHOTO_CHECK_VERSION` from `@receipt-ocr/vision` (for example `q1`). Our constant. */
      version: "token",
      /** Issues found: `blurry`, `dark`, `glare`, `overexposed`, `no_outline`. Absent when none (an empty list is dropped). */
      issues: "tokens",
      /** Contrast-normalised Laplacian variance of the receipt (0 to 1000), four decimals. */
      sharpness: "number",
      /** Raw p80 Laplacian variance of the print tiles (0 to 10 million), rounded: the score before normalising. */
      laplacian: "int",
      /** Luma p95 and p5 inside the receipt, 0..255. */
      p95: "int",
      p5: "int",
      /** Largest glare blob as a share of the receipt, three decimals. */
      glare: "number",
      /** The photo replaced one the user retook after a warning. */
      retaken: "bool",
      /** Time the check took on the device, ms. */
      ms: "int",
    },
  },
  /** On-device upright check from the review sheet; client-reported, checked against our own values. */
  upright: {
    group: {
      /** `turned`, `upright`, `unsure` (left as taken), `late` (a turn found after the photo was edited or sent) or `failed`. */
      decision: "token",
      /** Clockwise quarter turn the check found: 0, 90, 180 or 270 (0 unless it was sure). */
      turn: "int",
      /** The photo was sent at another turn than the check left it at: the user turned it. */
      changed: "bool",
      /** Time the check took on the device, ms. */
      ms: "int",
    },
  },
  /** A named action (admin action, auth endpoint). */
  action: "token",
  /** A short qualifier for events that need one (job kind, settings key). */
  kind: "token",
  /** The email template a message was made from (`email.*` events); one of a fixed set. */
  email_kind: "token",
  /** Resend's id for an accepted message. */
  provider_message_id: "id",
  count: "int",
  /** Feature flags and settings that shaped this unit of work. */
  flags: "token_map",

  file: {
    group: {
      size_bytes: "int",
      media_type: "token",
      /** Pixel size read from the uploaded bytes' header, before EXIF rotation. */
      width: "int",
      height: "int",
      /** `size_bytes` over `width` x `height`, to three decimals. */
      bytes_per_pixel: "number",
    },
  },

  /** OCR for this unit of work. Cost is summed over `job.attempt` events only. */
  ocr: {
    group: {
      /** The model that answered, or the last one tried. */
      model: "token",
      provider: "token",
      /** Model calls made (the chain falls back on failure). */
      calls: "int",
      /** A fallback model was called. */
      fallback: "bool",
      /** With `fallback`: why the chain's first model didn't answer (an `OcrFailureKind`). A closed set, no PII. */
      primary_failure_kind: "token",
      /** The extraction prompt version (`v2`), from `@receipt-ocr/ai`'s `PROMPT_VERSION`. Our constant, no PII. */
      prompt_version: "token",
      tokens_in: "int",
      tokens_out: "int",
      tokens_cached: "int",
      tokens_reasoning: "int",
      cost_micro_usd: "number",
      /** Calls in `cost_micro_usd` that timed out without usage, so their cost is an upper-bound estimate. */
      estimated_calls: "int",
      /** The first model got the chain's whole deadline because the previous attempt timed out. */
      extended_budget: "bool",
      confidence: "number",
      items_count: "int",
      /**
       * How many times the most repeated block of item lines repeats back to back (`repeatedItemRun`), when two or more;
       * `repeated_items` is flagged from `REPEATED_ITEMS_LIMIT`. A count, no item text.
       */
      repeated_items: "int",
      failure_kind: "token",
      /**
       * The AI SDK finish reason of the last call that ended unfinished (`length`, `content-filter`,
       * `error`, `other`, `interrupted`); unset when every call finished. A closed set, no PII.
       */
      stop_reason: "token",
    },
  },
  /** Per-step durations: `storage.put`, `db.insert`, `storage.get`, `ai.extract`, `db.complete`. */
  timings_ms: "number_map",

  queue: {
    group: {
      kind: "token",
      priority: "int",
      /** From when the job became runnable (`run_at`) to its claim, by the database clock. */
      wait_ms: "number",
      /** `succeeded`, `retry`, `deferred`, `dead` or `lost`. */
      outcome: "token",
      error_kind: "token",
      next_run_in_ms: "number",
      /** Why a run had nothing to do: `not-found`, `superseded`. */
      skipped: "token",
    },
  },
  /** One queue tick: what it claimed and how those runs ended, and what the reaper took back. */
  tick: {
    group: {
      claimed: "int",
      succeeded: "int",
      retried: "int",
      deferred: "int",
      dead: "int",
      lost: "int",
      reaped: "int",
      reaped_dead: "int",
      idle: "bool",
    },
  },

  /** A billing webhook or its apply job. Provider ids and states only, never amounts or emails. */
  billing: {
    group: {
      provider: "token",
      /** The provider's event type, e.g. `subscription.updated`. */
      event_type: "token",
      /** The provider's event id (`evt_…`). */
      event_id: "id",
      subscription_id: "id",
      /** The subscription status the event carried. */
      status: "token",
      /** `recorded`, `duplicate`, `ignored`, `rejected`, or the apply outcome (`applied`, `stale`, `unmatched`). */
      outcome: "token",
      /** Why a webhook was refused: `missing-signature`, `bad-signature`, `stale-signature`, `bad-body`. */
      rejection: "token",
      /**
       * Why an event wasn't linked (`UnmatchedReason`): refused as `unknown_transaction`,
       * `customer_mismatch`, `owner`, `price`, `test_mode` or `transaction_used` (the job then logs
       * `billing.unmatched` at warn level), or waiting as `no_transaction` or `subscription` (for
       * the link) or `transaction` (a full refund of a transaction not yet reported). On an applied event, `customer_mismatch` means it named another customer than
       * the stored one, which was kept (also a warning).
       */
      unmatched_reason: "token",
      /** The provider's transaction id (`txn_…`) an unmatched subscription or waiting refund named, or that charged a revoked subscription. An opaque id; no personal data. */
      transaction_id: "id",
      /** A full refund still waiting for its transaction three days on (the `billing.refund_wait_check` job, logged as `billing.refund_unresolved` at warn level). Set from our own event log; no personal data. */
      refund_unresolved: "bool",
      /** A revoked subscription was charged, for a period or a proration (logged as `billing.revoked_charged` at warn level, with `transaction_id` and `subscription_id`, to refund by hand). Set from our own row and the event's origin, billing period and item quantities; no personal data. */
      revoked_charged: "bool",
      /** A subscription whose workspace or buyer is gone can still charge, so the job cancels it. Set from the stored row's workspace and buyer links and the event's status; no personal data. */
      orphan_charging: "bool",
      /** A new subscription linked to a workspace that already had one able to charge (logged as `billing.duplicate_subscription` at warn level). Set from our own rows; no personal data. */
      duplicate_subscription: "bool",
      /** An adjustment's action: `refund`, `chargeback`, `credit` and their reversals. */
      adjustment_action: "token",
      /** Set when an applied event moved its workspace between plans (`free`, `pro`): the `plan_changed` product event. */
      plan_from: "token",
      plan_to: "token",
      /**
       * The provider's error code on a failed call, from a closed set: Paddle's `error.code` when
       * it is in `PADDLE_ERROR_CODES` (e.g. `transaction_default_checkout_url_not_set`), else
       * `other`. Our own list, never free text from the provider; no personal data.
       */
      provider_error_code: "token",
      /**
       * Why a checkout or portal was refused a provider customer (`CustomerRefusal`, logged as
       * `billing.customer_refused` at warn level). Our own closed set; no personal data.
       */
      customer_refused: "token",
      /** The provider's customer id (`ctm_…`) that was refused. An opaque id; no personal data. */
      customer_id: "id",
    },
  },

  /**
   * A database backup: the runner's `backup.run`, the `backup.check` job and the admin actions. Ids,
   * our own codes, sizes and counts of tables only; never row counts, hosts, keys or object names.
   */
  backup: {
    group: {
      run_id: "uuid",
      /** `schedule` or `manual`. */
      trigger: "token",
      /** `daily`, `weekly`, `monthly` or `manual`. */
      tier: "token",
      /**
       * `backup.run`: `succeeded`, `failed`, or why it made no copy (`schedule_off`, `in_flight`).
       * `backup.check` and `backup.overdue`: the health, `off`, `never`, `ok` or `overdue`.
       */
      outcome: "token",
      /** The stage a run failed at (`dump`, `upload`, `drill`). */
      stage: "token",
      dump_bytes: "int",
      encrypted_bytes: "int",
      /** Tables in the dump. */
      tables: "int",
      /** `backup.check`: hours since the newest good backup finished. */
      hours_since_success: "number",
    },
  },

  /**
   * `interest.answer`: an anonymous answer to a product question, set only when the request
   * succeeds. Our own codes, each checked against a closed list in `interest.ts`; never a user
   * or workspace id, and no free text.
   */
  interest: {
    group: {
      /** Which question and copy version: `on_device_v1`. */
      question: "token",
      /** `required`, `pay_or_switch`, `nice` or `not_important`. */
      answer: "token",
      /** The optional follow-up: `offline`, `device_only`, `no_ai_provider` or `rules`. */
      reason: "token",
      /** The page it was answered on: `pricing`. */
      surface: "token",
    },
  },

  error: { group: ERROR_FIELDS },
  /** Names of problems logged while this unit ran (`receipt.calls_not_recorded`). */
  notices: "tokens",
  /** The `notices` logged at error level: each becomes a Sentry issue, the warnings beside them don't. */
  error_notices: "tokens",

  /**
   * `receipt.update`: what a saved correction changed, worked out from the stored and sent lines (`editedItems`) and the
   * review reasons. Counts and booleans only; no item text or amounts, no PII. The line counts are set only when a
   * line was edited.
   */
  receipt_edit: {
    group: {
      /** The totals check complained before the save, and after it. */
      totals_mismatch_before: "bool",
      totals_mismatch_after: "bool",
      /** The lines don't add up (`linesCheck`). Left out without a subtotal or a line, or when a line has no amount. */
      lines_mismatch_before: "bool",
      lines_mismatch_after: "bool",
      /** Lines after the save. */
      lines_total: "int",
      lines_changed: "int",
      lines_added: "int",
      lines_removed: "int",
      /** Of the changed lines, how many had each of these corrected. */
      lines_name: "int",
      lines_quantity: "int",
      lines_unit_price: "int",
      lines_amount: "int",
    },
  },

  // Event-specific
  checks: "token_map",
  counts: "number_map",
  /** `settings.invalid_row` (error level): a saved settings row that can't be read; `kind` is its key (`plans`, `ocr`, `originals`). */
  settings: {
    group: {
      /** What is used instead (`UnreadableSource`): `last_read`, `readable_steps` or `defaults`. */
      source: "token",
      /** The schema paths that failed (`pro.receiptsPerDay`, `chain.0.model`). Never a value; no PII. */
      invalid_paths: "tokens",
    },
  },
  /** maintenance.purge: the tables whose purge failed this run (`sessions`, `verifications`). */
  failed_tables: "tokens",
  topic: "token",
  message_length: "int",
  delivered: "bool",
  /** Contact form: `queued`, `rate_limited` or `enqueue_failed`. */
  auto_reply: "token",
  /** Contact form: where a stored support message came from (`help`, `receipt`, `public`). */
  support_source: "token",
  /** Contact form: the stored message is linked to a receipt in the sender's workspace. */
  has_receipt: "bool",
  turnstile_errors: "tokens",
  /** Orphan sweep: a sample of stored-file keys no row points at (`users/<user id>/receipts/<receipt id>.<ext>`, `originals/<receipt id>-<nonce>.jpg`). */
  storage_keys: "tokens",
  /** Newsletter routes and the sign-up opt-in job: the step and its result (`confirm_sent`, `opted_out`, `rate_limited`). No address. */
  newsletter: "token",
  /** Newsletter routes: which list, `product_updates` or `on_device`. */
  newsletter_list: "token",
  /** CSP reports: the directive and the blocked host or keyword only. */
  violations: { list: { directive: "token", blocked: "token" } },
} as const satisfies FieldSpec;

type ValueOf<K> = K extends "uuid" | "id" | "token" | "route"
  ? string
  : K extends "int" | "number"
    ? number
    : K extends "bool"
      ? boolean
      : K extends "tokens"
        ? string[]
        : K extends "token_map"
          ? Record<string, string | number | boolean>
          : K extends "number_map"
            ? Record<string, number>
            : K extends { readonly group: infer S }
              ? Fields<S>
              : K extends { readonly list: infer S }
                ? Fields<S>[]
                : never;

type Fields<S> = { -readonly [P in keyof S]?: ValueOf<S[P]> | null };

/** One unit of work's event, built up while it runs and emitted once. */
export type WideEvent = Fields<typeof EVENT_SCHEMA> & { event: string };

/** Fields any code may add to the current event. */
export type WideEventFields = Fields<typeof EVENT_SCHEMA>;

export type ErrorFields = Fields<typeof ERROR_FIELDS>;
