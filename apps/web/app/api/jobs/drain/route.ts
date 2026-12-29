import { after, NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/cron-auth";
import { cronSecret } from "@/lib/env";
import { jsonError, withRequestEvent } from "@/lib/http";
import { drainQueue } from "@/lib/jobs";
import type { WideEvent } from "@/lib/log";
import { runtime } from "@/lib/runtime";

/** Vercel's maximum on Hobby (Pro allows more). `ROUTE_BUDGET_MS` in `lib/jobs.ts` fits inside it. */
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * The pg_net call in production gives up after 60 s. A pass still running at this point is
 * answered 202 and finishes in `after()`, so no caller has to stay connected for it.
 */
const ANSWER_WITHIN_MS = 45_000;

/**
 * Runs the job queue once: reaps expired leases, then claims and runs due
 * jobs within a time and job budget. Called by Vercel Cron (GET, daily) and
 * Supabase pg_cron through pg_net (POST, every 5 minutes; see STALE_AFTER_MS) with
 * `Authorization: Bearer $CRON_SECRET`. It sees every workspace's jobs, so
 * the secret is the only gate: a missing one refuses everything.
 */
const spec = { event: "jobs.drain", route: "/api/jobs/drain", routine: true };
export const GET = withRequestEvent(spec, drain);
export const POST = withRequestEvent(spec, drain);

async function drain(request: Request, _context: unknown, event: WideEvent) {
  const startedAt = Date.now();
  const auth = checkCronAuth(request.headers.get("authorization"), cronSecret());
  if (auth !== "ok") {
    // Only a missing secret is a notice (rare, an ops problem). Unauthorized calls are anyone's to send, so
    // they stay routine and sampled; callers get the same 401 either way and can't tell if CRON_SECRET is set.
    if (auth === "unconfigured") event.notices = ["jobs.drain_unconfigured"];
    else event.outcome = "unauthorized";
    return jsonError(401, "Unauthorized", { "Cache-Control": "no-store" });
  }
  const pass = runtime.runPromise(drainQueue(startedAt, { request_id: event.request_id }));
  // A callback, not the promise: Next then also waits for the log flushes the pass schedules.
  after(() => pass);
  const summary = await Promise.race([pass, elapsed(ANSWER_WITHIN_MS)]);
  if (!summary) {
    // What it claimed is on its `job.tick` event, under this request's id.
    event.outcome = "running";
    return NextResponse.json(
      { running: true },
      { status: 202, headers: { "Cache-Control": "no-store" } },
    );
  }
  event.count = summary.claimed;
  event.outcome = summary.claimed === 0 && summary.reaped === 0 ? "idle" : "ran";
  return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
}

const elapsed = (ms: number) =>
  new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), ms).unref();
  });
