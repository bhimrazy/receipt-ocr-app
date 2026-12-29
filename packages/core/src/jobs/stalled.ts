import { sql } from "@receipt-ocr/db";
import { Effect } from "effect";
import { Db } from "../services";
import { DRAIN_STALLED_AFTER_MS } from "./live";
import { inForce } from "./queue";

const limit = sql.raw(`interval '${DRAIN_STALLED_AFTER_MS / 1000} seconds'`);

const notPaused = sql`not exists (select 1 from job_controls c
  where c.scope in ('queue', 'kind:' || j.kind) and ${inForce})`;

/**
 * Whether the drain has stopped: work has been due for `DRAIN_STALLED_AFTER_MS` (a queued job, or
 * a running one whose lease nobody reaped) and no unfiltered tick ran anywhere in that time.
 *
 * Both halves matter. A backlog or an owner at the running cap waits long while ticks go on, and an
 * idle queue has nothing waiting; neither is a stopped drain. Any kind's tick counts, so a job whose
 * kind only a newer or older release serves doesn't fail the deploy that follows.
 *
 * The tick is read first: while the drain runs, the query ends there and never touches `jobs`.
 */
export const drainStalled = Effect.flatMap(Db, ({ use }) =>
  use((db) =>
    db
      .execute<{ stalled: boolean }>(
        sql`select case
          when exists (select 1 from job_controls t
            where t.scope like 'tick:%' and t.updated_at >= now() - ${limit}) then false
          else exists (select 1 from jobs j
              where j.state = 'queued' and j.run_at < now() - ${limit} and ${notPaused})
            or exists (select 1 from jobs j
              where j.state = 'running' and j.locked_until < now() - ${limit} and ${notPaused})
        end as stalled`,
      )
      .then((r) => r.rows),
  ),
).pipe(Effect.map((rows) => rows[0]?.stalled === true));
