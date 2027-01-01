import { sql } from "@receipt-ocr/db";
import { probeBucket } from "@receipt-ocr/storage";
import { Duration, Effect } from "effect";
import { loadStorageConfig } from "./config";
import { drainStalled } from "./jobs/stalled";
import { Db } from "./services";
import { logger } from "./telemetry/logger";

export type CheckStatus = "ok" | "down" | "not_configured";

export interface Readiness {
  ok: boolean;
  checks: { database: CheckStatus; storage: CheckStatus; queue: CheckStatus };
}

/** Each dependency gets this long; an uptime monitor wants a fast answer, not a hung request. */
export const READINESS_TIMEOUT = Duration.seconds(2);

const status = <E, R>(check: Effect.Effect<unknown, E, R>): Effect.Effect<CheckStatus, never, R> =>
  check.pipe(
    Effect.timeoutOrElse({
      duration: READINESS_TIMEOUT,
      orElse: () => Effect.fail("timeout" as const),
    }),
    Effect.as("ok" as const),
    Effect.orElseSucceed(() => "down" as const),
  );

type Timeouts = { statement: string; idle: string };

/**
 * A preview or production on Vercel, or a production build served from a real host. Local and CI
 * runs of the production build use localhost, and their databases have no role settings.
 */
function isDeployed(env: Record<string, string | undefined>): boolean {
  if (env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview") return true;
  if (env.NODE_ENV !== "production" || !env.BETTER_AUTH_URL) return false;
  return !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(env.BETTER_AUTH_URL.trim());
}

let timeoutsReported = false;

/**
 * Logs `db.timeouts_missing` once per process when the app's role has no server-side limit (a
 * restored or new database whose `ALTER ROLE` step was skipped, docs/architecture/db.md).
 */
function checkTimeouts(row: Timeouts | undefined) {
  if (!row || timeoutsReported || !isDeployed(process.env)) return;
  if (row.statement !== "0" && row.idle !== "0") return;
  timeoutsReported = true;
  logger.error({
    event: "db.timeouts_missing",
    unit: "log",
    checks: {
      statement_timeout: row.statement !== "0",
      idle_in_transaction_session_timeout: row.idle !== "0",
    },
  });
}

/** The probe reads the role's timeouts instead of `select 1`, so checking them costs no extra query. */
const database = status(
  Effect.flatMap(Db, ({ use }) =>
    use((db) =>
      db
        .execute<Timeouts>(
          sql`select current_setting('statement_timeout') as statement,
            current_setting('idle_in_transaction_session_timeout') as idle`,
        )
        .then((r) => r.rows),
    ),
  ).pipe(Effect.tap((rows) => Effect.sync(() => checkTimeouts(rows[0])))),
);

/** Down when due jobs wait and nothing drains them. A failed read is down too: it can't tell. */
const queue = status(Effect.filterOrFail(drainStalled, (stalled) => !stalled));

/** Storage is reported but optional: without storage config it is `not_configured`, not down. */
const storage = Effect.option(loadStorageConfig).pipe(
  Effect.flatMap((config) =>
    config._tag === "None"
      ? Effect.succeed("not_configured" as const)
      : status(Effect.tryPromise((signal) => probeBucket(config.value, signal))),
  ),
);

/**
 * Readiness: can this instance serve requests, and is background work moving? Everything is
 * checked in parallel. Only statuses come back, never error text, hosts or versions.
 */
export const checkReadiness: Effect.Effect<Readiness, never, Db> = Effect.all(
  { database, storage, queue },
  { concurrency: "unbounded" },
).pipe(
  Effect.map((checks) => ({
    ok: checks.database === "ok" && checks.storage !== "down" && checks.queue === "ok",
    checks,
  })),
);
