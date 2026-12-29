import type { ModelId } from "@receipt-ocr/ai";
import { sql } from "@receipt-ocr/db";
import { Effect } from "effect";
import { activeChain } from "./ocr";
import { Db } from "./services";
import { providerAvailability, Settings } from "./settings";
import type { Queryable } from "./usage";

/**
 * Whether the first model in the OCR chain keeps failing. The next model reads the scans, so users
 * see no error and nothing else reports it. Used by the `ocr.model_check` job and the Operations page.
 */

/** Different scans that must have failed: a retry of one bad photo counts once. */
export const FAILING_MIN_SCANS = 3;
/** How long the failures must go on. Longer than a usual provider outage or any 429 cooldown (10 min). */
export const FAILING_MIN_HOURS = 6;
/** Kinds one person's unusual files can cause, so they must come from at least two users. */
const FILE_DEPENDENT: ReadonlySet<string> = new Set(["timeout", "refused", "invalid-output"]);
/** How far back calls are read; an incident older than this shows this as its start. */
const LOOKBACK_DAYS = 90;

export type FirstModelFailure = {
  model: ModelId;
  /** The most common `ocr_calls.status` among the failed calls. */
  failureKind: string;
  /** Different receipts whose call to the model failed. */
  scans: number;
  /** The first failed call since the model last read a scan. */
  since: Date;
};

export type FailureRun = {
  kind: string;
  scans: number;
  users: number;
  since: Date;
  latest: Date;
  /** The database's clock. */
  now: Date;
};

/**
 * A rejected key, an empty balance or a retired model (`not-configured`) stays broken until someone
 * acts, so its time runs to `now`: one burst of uploads is enough. Other kinds can pass by
 * themselves, so for them a later failure must show that they didn't.
 */
export function isFailing({ kind, scans, users, since, latest, now }: FailureRun): boolean {
  const until = kind === "not-configured" ? now : latest;
  return (
    scans >= FAILING_MIN_SCANS &&
    until.getTime() - since.getTime() >= FAILING_MIN_HOURS * 3_600_000 &&
    (users >= 2 || !FILE_DEPENDENT.has(kind))
  );
}

/**
 * The run of failures since `model` last read a scan, or null when it isn't failing. Calls count from
 * the last save of the OCR settings and only in first place, so failures from before an admin changed
 * the chain, or as a fallback (which only sees scans another model failed on), don't.
 * `bad-image` and `unsupported-file` blame the file, so they are neither a failure nor a success.
 */
export async function firstModelFailure(
  db: Queryable,
  model: ModelId,
): Promise<FirstModelFailure | null> {
  const { rows } = await db.execute<{
    scans: number;
    users: number;
    since: string | Date | null;
    latest: string | Date | null;
    now: string | Date;
    kind: string | null;
  }>(sql`
    with calls as materialized (
      select receipt_id, user_id, status, created_at from ocr_calls
      where model = ${model} and step = 0
        and created_at >= greatest(
          now() - make_interval(days => ${LOOKBACK_DAYS}),
          (select updated_at from app_settings where key = 'ocr'))
    )
    select count(distinct receipt_id)::int as scans, count(distinct user_id)::int as users,
      min(created_at) as since, max(created_at) as latest, now() as now, mode() within group (order by status) as kind
    from calls
    where status not in ('ok', 'bad-image', 'unsupported-file')
      and created_at > coalesce(
        (select max(created_at) from calls where status = 'ok'), '-infinity'::timestamptz)`);
  const row = rows[0];
  if (!row?.since || !row.latest || !row.kind) return null;
  const run: FailureRun = {
    kind: row.kind,
    scans: Number(row.scans),
    users: Number(row.users),
    since: new Date(row.since),
    latest: new Date(row.latest),
    now: new Date(row.now),
  };
  return isFailing(run)
    ? { model, failureKind: run.kind, scans: run.scans, since: run.since }
    : null;
}

/** `firstModelFailure` for the model that is first now: enabled, and with a key on the server. */
export const currentFirstModelFailure = Effect.gen(function* () {
  const settings = yield* Settings;
  const { use } = yield* Db;
  const [first] = activeChain(yield* settings.ocr, yield* providerAvailability);
  return first ? yield* use((db) => firstModelFailure(db, first.model)) : null;
});
