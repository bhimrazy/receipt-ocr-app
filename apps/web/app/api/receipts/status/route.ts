import { JobQueue, ReceiptRepo } from "@receipt-ocr/core";
import { Effect } from "effect";
import { after, NextResponse } from "next/server";
import { annotateCaller, jsonError, runRoute, withRequestEvent } from "@/lib/http";
import { kickJob } from "@/lib/jobs";
import { errorFields, logger } from "@/lib/log";
import { getActiveScope } from "@/lib/session";

/** Room for a kicked job's attempt (OCR deadline 50 s) and its writes. */
export const maxDuration = 120;

/**
 * Workspace-wide receipt counts, so list pollers refresh only when something changed. While
 * receipts are being read, a poll also runs one stalled receipt job of this workspace after the
 * response, as the receipt page's poll does for its own. One a poll; the queue's per-user cap
 * bounds how many run at once, however many tabs poll.
 */
export const GET = withRequestEvent(
  { event: "receipt.counts", route: "/api/receipts/status", routine: true },
  async (_request, _context, event) => {
    const scope = await getActiveScope();
    if (!scope) return jsonError(401, "Unauthorized");
    annotateCaller(event, { scope });
    return runRoute(
      Effect.gen(function* () {
        const counts = yield* Effect.flatMap(ReceiptRepo, (repo) => repo.counts(scope));
        const stalledJob =
          counts.inFlight > 0
            ? yield* Effect.flatMap(JobQueue, (queue) =>
                queue.stalledReceiptJob(scope.organizationId),
              ).pipe(
                Effect.tapError((error) =>
                  Effect.sync(() =>
                    logger.error({
                      event: "receipts.stalled_lookup_failed",
                      unit: "log",
                      request_id: event.request_id,
                      error: errorFields(error),
                    }),
                  ),
                ),
                Effect.orElseSucceed(() => null),
              )
            : null;
        return { counts, stalledJob };
      }),
      ({ counts, stalledJob }) => {
        if (stalledJob) {
          event.job_id = stalledJob;
          after(() => kickJob(stalledJob, { request_id: event.request_id, trigger: "poll" }));
        }
        return NextResponse.json(counts, { headers: { "Cache-Control": "no-store" } });
      },
      event,
    );
  },
);
