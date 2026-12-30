import {
  and,
  desc,
  eq,
  gte,
  isNotNull,
  ocrCalls,
  organization,
  sql,
  type DbClient,
  type SQL,
} from "@receipt-ocr/db";
import { Effect } from "effect";
import { liveReceiptJob } from "./jobs/live";
import { LOCK_NAMESPACES } from "./locks";
import { FREE_FAILED_ROUNDS, type PlanId, type QuotaScope } from "./plans";
import { isReceiptId } from "./repository";
import { Db } from "./services";

/**
 * Usage counted from the append-only ledger (`ocr_rounds`, `ocr_calls`), never
 * from `receipts`, so deleting a receipt or a workspace gives nothing back.
 *
 * - A round is one upload or one retry, recorded when it is accepted, with the
 *   plan of its workspace at that moment (`ocr_rounds.plan`): the allowance it
 *   draws from.
 * - A plan's `scope` says whose rounds its day and month limits count.
 *   `workspace` (the default on both plans): the workspace's rounds of that
 *   plan, whoever uploaded them, plus the uploader's own rounds of that plan in
 *   workspaces since deleted, unless they carry an allowance key. On Free, also the rounds of every other workspace
 *   with the same owner, live or deleted (`allowanceKeys`): one owner has one
 *   Free allowance. `user`: the user's rounds of that plan across every
 *   workspace. A member's Pro scans never use up a Free allowance, nor the
 *   reverse.
 * - Within a window: receipts read successfully, counted once, plus rounds
 *   still in flight (their job is live, or they are recent with no calls yet),
 *   plus finished failed rounds beyond the first `FREE_FAILED_ROUNDS` of the
 *   window. A few bad photos are free; a stream of them (each one a paid model
 *   call) is not.
 * - The burst limit counts a user's rounds, failed ones included. The plan's
 *   daily pool counts rounds of that plan, platform-wide. The global cap counts
 *   rounds plus model-calling retry attempts: each one costs.
 */

export type UsageCounts = {
  userMinute: number;
  /** Today's and this month's rounds of the plan for its scope (the user or the workspace). */
  day: number;
  /** Null when the plan has no monthly limit. */
  month: number | null;
  /** Whether part of the day's and of the month's count is from the owner's other or deleted Free workspaces. */
  elsewhere: { day: boolean; month: boolean };
  /** Rounds of the plan today across every user; null when the plan has no pool. */
  planDay: number | null;
  globalDay: number | null;
};

export type UsageWindow = {
  dayStart: Date;
  minuteStart: Date;
  /** Set when the plan has a monthly limit. */
  monthStart: Date | null;
  /** Rounds younger than this with no calls yet are in flight. */
  pendingSince: Date;
  /** The allowance this round draws from, written to `ocr_rounds.plan`. */
  plan: PlanId;
  /** Whose rounds the day and month count. */
  scope: QuotaScope;
  /**
   * On a Free workspace, its owner's keys (`allowanceKeys` in free-allowance.ts), current first:
   * rounds with any of them count too, and new rounds get the first.
   */
  allowanceKeys: readonly string[];
  includePlanPool: boolean;
  includeGlobal: boolean;
};

/** Whose usage is counted: the uploader, and the workspace for pooled plans. */
export type UsageSubject = { userId: string; organizationId: string };

/** A database handle or an open transaction. */
export type Queryable = Pick<DbClient, "execute">;

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`;

/**
 * One row per round `which` (over `r`) selects since `since`: `counted` (read successfully, or in
 * flight, see the rules above) and `failed_paid` (over, called a model, none succeeded). Each round's
 * calls are read once through a LATERAL aggregate, which probes `ocr_calls_receipt_round_attempt_step_idx`.
 * Keep it an aggregate: an `exists` inside an `or` may be planned as a hashed subplan that scans every
 * successful call on the platform. `pendingSince` null leaves rounds in flight out (admin lists).
 *
 * A round's job is live while it is queued or running (waiting, or between automatic retries): in
 * flight whatever calls it has made, so neither a backlog nor a failed first attempt makes room in
 * the quota. Only an orphaned job (see `liveReceiptJob`) stops counting; a job waiting behind a
 * backlog, its owner's cap or a pause keeps holding quota. A round with no calls yet
 * is in flight while it is younger than `pendingSince` (waiting or running, or died, until it ages out).
 * A round that read is counted whatever its job, so its job isn't looked up (`live` is false).
 * `elsewhere` marks the owner's rounds outside the workspace being checked.
 */
const roundOutcomes = (
  which: SQL,
  since: Date,
  pendingSince: Date | null,
  elsewhere: SQL = sql`false`,
) => {
  const inFlight =
    pendingSince === null
      ? sql`false`
      : sql`(rj.live or (r.created_at >= ${ts(pendingSince)} and rc.calls = 0))`;
  return sql`select r.receipt_id, r.created_at,
      (rc.ok or ${inFlight}) as counted,
      (not rc.ok and not rj.live and rc.paid) as failed_paid,
      ${elsewhere} as elsewhere
    from ocr_rounds r
    cross join lateral (
      select coalesce(bool_or(c.status = 'ok'), false) as ok, count(*) as calls,
        coalesce(bool_or(c.model is not null), false) as paid
      from ocr_calls c where c.receipt_id = r.receipt_id and c.round = r.round
    ) rc
    cross join lateral (
      select count(*) > 0 as live from jobs j
      where not rc.ok and j.receipt_id = r.receipt_id and ${liveReceiptJob("j")} and (j.payload->>'round')::int = r.round
    ) rj
    where ${which} and r.created_at >= ${ts(since)}`;
};

const NULL_INT = sql`null::int`;

/** "Used" over `roundOutcomes` rows (aliased `m`) that `within` keeps. */
const usedOf = (within: SQL) =>
  sql<number>`(count(distinct m.receipt_id) filter (where m.counted and ${within})
    + greatest(0, count(*) filter (where m.failed_paid and ${within}) - ${FREE_FAILED_ROUNDS}))::int`;

export async function countUsage(
  db: Queryable,
  subject: UsageSubject,
  window: UsageWindow,
): Promise<UsageCounts> {
  const { userId, organizationId } = subject;
  const earliest =
    window.monthStart && window.monthStart < window.dayStart ? window.monthStart : window.dayStart;
  const keyed =
    window.scope === "workspace" && window.allowanceKeys.length > 0
      ? sql`(r.allowance_key is not null and r.allowance_key in ${window.allowanceKeys})`
      : null;
  // A keyed round of a deleted workspace counts for that workspace's owner, not for its uploader too.
  const here = sql`(r.organization_id = ${organizationId} or (r.organization_id is null and r.user_id = ${userId} and r.allowance_key is null))`;
  const whose =
    window.scope === "workspace"
      ? sql`${keyed ? sql`(${here} or ${keyed})` : here} and r.plan = ${window.plan}`
      : sql`r.user_id = ${userId} and r.plan = ${window.plan}`;
  const elsewhere = keyed
    ? sql`(r.organization_id is distinct from ${organizationId} and ${keyed})`
    : undefined;
  const ownSince = (start: Date | null) =>
    keyed && start ? usedOf(sql`m.created_at >= ${ts(start)} and not m.elsewhere`) : NULL_INT;
  const rows = await db
    .execute<{
      user_minute: number;
      day: number;
      month: number | null;
      own_day: number | null;
      own_month: number | null;
      plan_day: number | null;
      global_day: number | null;
    }>(
      // The day and the month come from one pass over the month's rounds.
      sql`select
    (select count(*)::int from ocr_rounds r
      where r.user_id = ${userId} and r.created_at >= ${ts(window.minuteStart)}) as user_minute,
    u.day, u.month, u.own_day, u.own_month,
    ${window.includePlanPool ? planRoundsSince(window.plan, window.dayStart) : NULL_INT} as plan_day,
    ${window.includeGlobal ? roundsSince(window.dayStart) : NULL_INT} as global_day
  from (select
      ${usedOf(sql`m.created_at >= ${ts(window.dayStart)}`)} as day,
      ${window.monthStart ? usedOf(sql`m.created_at >= ${ts(window.monthStart)}`) : NULL_INT} as month,
      ${ownSince(window.dayStart)} as own_day, ${ownSince(window.monthStart)} as own_month
    from (${roundOutcomes(whose, earliest, window.pendingSince, elsewhere)}) m) u`,
    )
    .then((r) => r.rows);
  const row = rows[0];
  const orZero = (value: number | null | undefined, on: boolean) => (on ? (value ?? 0) : null);
  return {
    userMinute: row?.user_minute ?? 0,
    day: row?.day ?? 0,
    month: orZero(row?.month, window.monthStart !== null),
    elsewhere: {
      day: typeof row?.own_day === "number" && row.own_day < row.day,
      month: typeof row?.own_month === "number" && row.own_month < (row.month ?? 0),
    },
    planDay: orZero(row?.plan_day, window.includePlanPool),
    globalDay: orZero(row?.global_day, window.includeGlobal),
  };
}

/**
 * Serializes one subject's quota check and reservation; released at commit.
 * Always the user, then the workspace on a workspace-scoped plan (two members
 * can't both take its last scan), then on Free the owner's allowance (nor can
 * two of their workspaces). Always in that order, so two uploads can't deadlock.
 * The platform-wide pool and the global cap take no lock: concurrent uploads by
 * different users can pass them together, so either can overshoot by at most the
 * number of uploads in flight at that moment.
 */
export async function lockQuota(
  db: Queryable,
  subject: UsageSubject,
  pooled: boolean,
  allowanceKey?: string,
) {
  await db.execute(
    sql`select pg_advisory_xact_lock(${LOCK_NAMESPACES.user}, hashtext(${subject.userId}))`,
  );
  if (pooled) {
    await db.execute(
      sql`select pg_advisory_xact_lock(${LOCK_NAMESPACES.workspace},hashtext(${subject.organizationId}))`,
    );
  }
  if (allowanceKey) {
    await db.execute(
      sql`select pg_advisory_xact_lock(${LOCK_NAMESPACES.allowance}, hashtext(${allowanceKey}))`,
    );
  }
}

/** Per-user "used today" for admin lists, every plan: the quota's rule without rounds in flight. */
export const receiptsReadSince = (userColumn: SQL, since: Date) =>
  sql<number>`(select ${usedOf(sql`true`)} from (${roundOutcomes(sql`r.user_id = ${userColumn}`, since, null)}) m)`;

/** A plan's daily pool: rounds of that plan started since `since`, every user, failed ones included. */
const planRoundsSince = (plan: PlanId, since: Date) =>
  sql<number>`(select count(*) from ocr_rounds r where r.plan = ${plan} and r.created_at >= ${ts(since)})::int`;

/**
 * What OCR_DAILY_CAP is checked against, all users since `since`: rounds
 * started, plus each automatic retry attempt that called a model. A round
 * can make up to four attempts, and the cap bounds spend, not uploads.
 */
export const roundsSince = (since: Date) =>
  sql<number>`((select count(*) from ocr_rounds r where r.created_at >= ${ts(since)})
    + (select count(*) from (select distinct c.receipt_id, c.round, c.job_attempt from ocr_calls c
        where c.created_at >= ${ts(since)} and c.job_attempt > 1 and c.model is not null) retries))::int`;

/**
 * Which calls a rollup covers. A workspace page passes the caller's active
 * workspace; only platform admins may ask for "all".
 */
export type UsageScope = { organizationId: string } | "all";

export type UsageTotals = {
  /** Distinct receipts with a successful call. */
  receipts: number;
  calls: number;
  failedCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** Sum of known costs, micro-USD. */
  costMicroUsd: number;
  /** Calls with no known cost (no tokens reported, or no price). */
  unpricedCalls: number;
};

const num = (expr: SQL) => sql<number>`${expr}`.mapWith(Number);

const totals = {
  receipts: num(
    sql`count(distinct ${ocrCalls.receiptId}) filter (where ${ocrCalls.status} = 'ok')`,
  ),
  calls: num(sql`count(*)`),
  failedCalls: num(sql`count(*) filter (where ${ocrCalls.status} <> 'ok')`),
  inputTokens: num(sql`coalesce(sum(${ocrCalls.inputTokens}), 0)::bigint`),
  cachedInputTokens: num(sql`coalesce(sum(${ocrCalls.cachedInputTokens}), 0)::bigint`),
  cacheWriteTokens: num(sql`coalesce(sum(${ocrCalls.cacheWriteTokens}), 0)::bigint`),
  outputTokens: num(sql`coalesce(sum(${ocrCalls.outputTokens}), 0)::bigint`),
  reasoningTokens: num(sql`coalesce(sum(${ocrCalls.reasoningTokens}), 0)::bigint`),
  costMicroUsd: num(sql`coalesce(sum(${ocrCalls.costMicroUsd}), 0)::bigint`),
  unpricedCalls: num(sql`count(*) filter (where ${ocrCalls.costMicroUsd} is null)`),
};

/** Model calls only: rounds that failed before calling a model cost nothing. */
const scoped = (scope: UsageScope, since: Date) =>
  and(
    gte(ocrCalls.createdAt, since),
    isNotNull(ocrCalls.model),
    scope === "all" ? undefined : eq(ocrCalls.organizationId, scope.organizationId),
  );

const DAY = sql<string>`to_char(date_trunc('day', ${ocrCalls.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`;

/** One row per UTC day that had calls, oldest first. */
export const usageByDay = (scope: UsageScope, since: Date) =>
  Effect.flatMap(Db, ({ use }) =>
    use((db): Promise<(UsageTotals & { day: string })[]> =>
      db
        .select({ day: DAY, ...totals })
        .from(ocrCalls)
        .where(scoped(scope, since))
        .groupBy(sql`1`)
        .orderBy(sql`1`),
    ),
  );

export type ModelUsage = UsageTotals & {
  model: string;
  provider: string;
  /** Successful calls that were a fallback (not the chain's first step). */
  fallbackCalls: number;
  /** Latency of successful calls; null without any. */
  p50Ms: number | null;
  p95Ms: number | null;
};

const percentile = (p: number) =>
  sql<
    number | null
  >`percentile_cont(${p}) within group (order by ${ocrCalls.latencyMs}) filter (where ${ocrCalls.status} = 'ok')`.mapWith(
    (v) => (v == null ? null : Math.round(Number(v))),
  );

/** One row per model, most expensive first. */
export const usageByModel = (scope: UsageScope, since: Date) =>
  Effect.flatMap(Db, ({ use }) =>
    use((db): Promise<ModelUsage[]> =>
      db
        .select({
          // Never null here: `scoped` keeps model calls only.
          model: sql<string>`${ocrCalls.model}`,
          provider: sql<string>`${ocrCalls.provider}`,
          ...totals,
          fallbackCalls: num(
            sql`count(*) filter (where ${ocrCalls.status} = 'ok' and ${ocrCalls.step} > 0)`,
          ),
          p50Ms: percentile(0.5),
          p95Ms: percentile(0.95),
        })
        .from(ocrCalls)
        .where(scoped(scope, since))
        .groupBy(ocrCalls.model, ocrCalls.provider)
        .orderBy(desc(totals.costMicroUsd), ocrCalls.model),
    ),
  );

export type WorkspaceUsage = UsageTotals & {
  /** Null for calls of a deleted workspace, grouped together. */
  organizationId: string | null;
  name: string | null;
};

/** Platform-wide, per workspace, most expensive first. Admin only. */
export const usageByWorkspace = (since: Date, limit = 50) =>
  Effect.flatMap(Db, ({ use }) =>
    use((db): Promise<WorkspaceUsage[]> =>
      db
        .select({ organizationId: ocrCalls.organizationId, name: organization.name, ...totals })
        .from(ocrCalls)
        .leftJoin(organization, eq(organization.id, ocrCalls.organizationId))
        .where(scoped("all", since))
        .groupBy(ocrCalls.organizationId, organization.name)
        .orderBy(desc(totals.costMicroUsd))
        .limit(limit),
    ),
  );

/** Every call made for one receipt of the workspace, in order. */
export const receiptCalls = (receiptId: string, organizationId: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      if (!isReceiptId(receiptId)) return [];
      return db
        .select({
          round: ocrCalls.round,
          jobAttempt: ocrCalls.jobAttempt,
          step: ocrCalls.step,
          model: ocrCalls.model,
          status: ocrCalls.status,
          latencyMs: ocrCalls.latencyMs,
          inputTokens: ocrCalls.inputTokens,
          cachedInputTokens: ocrCalls.cachedInputTokens,
          outputTokens: ocrCalls.outputTokens,
          reasoningTokens: ocrCalls.reasoningTokens,
          costMicroUsd: ocrCalls.costMicroUsd,
          createdAt: ocrCalls.createdAt,
        })
        .from(ocrCalls)
        .where(and(eq(ocrCalls.receiptId, receiptId), eq(ocrCalls.organizationId, organizationId)))
        .orderBy(ocrCalls.round, ocrCalls.jobAttempt, ocrCalls.step);
    }),
  );
