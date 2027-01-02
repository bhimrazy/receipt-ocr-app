import {
  deleteReceipt,
  JobQueue,
  parseReceiptPatch,
  ReceiptRepo,
  type ReceiptScope,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { confirmedDelete } from "@/lib/confirm-delete";
import {
  annotateCaller,
  crossOriginResponse,
  jsonError,
  runRoute,
  withRequestEvent,
} from "@/lib/http";
import { MAX_RECEIPT_JSON_BYTES, readJson } from "@/lib/json-body";
import { kickJob } from "@/lib/jobs";
import type { WideEvent } from "@/lib/log";
import { getActiveScope, getSession } from "@/lib/session";
import { readOnlyRefusal } from "@/lib/read-only";
import { refuseOverLimit } from "@/lib/user-rate-limit";

type Params = { params: Promise<{ id: string }> };

const notFound = () => jsonError(404, "Receipt not found");
/** For someone with the edit form open. */
const goneWhileEditing = () =>
  jsonError(
    404,
    "This receipt was deleted, or you can no longer change it. Your changes weren't saved.",
  );

/** Room for a kicked job's attempt (OCR deadline 50 s) and its writes. */
export const maxDuration = 120;

/** Corrections a user may save a minute; each can rewrite every line of a receipt. */
const SAVES_PER_MINUTE = 60;

/**
 * Status for the polling client. While the receipt is processing, a poll
 * that finds its job due and claimable but not running (its drain ran out of
 * time, or its function was killed) runs that job after the response. A job
 * nobody polls for still waits for the next drain.
 */
export const GET = withRequestEvent(
  { event: "receipt.poll", route: "/api/receipts/[id]", routine: true },
  poll,
);

async function poll(_request: Request, { params }: Params, event: WideEvent) {
  const scope = await getActiveScope();
  if (!scope) return jsonError(401, "Unauthorized");
  annotateCaller(event, { scope });
  const { id } = await params;
  event.receipt_id = id;
  return runRoute(
    Effect.gen(function* () {
      const receipt = yield* Effect.flatMap(ReceiptRepo, (repo) => repo.status(id, scope));
      const dueJob =
        receipt?.status === "processing"
          ? yield* Effect.flatMap(JobQueue, (queue) => queue.dueReceiptJob(receipt.id)).pipe(
              Effect.orElseSucceed(() => null),
            )
          : null;
      return { receipt, dueJob };
    }),
    ({ receipt, dueJob }) => {
      if (dueJob) {
        event.job_id = dueJob;
        after(() => kickJob(dueJob, { request_id: event.request_id, trigger: "poll" }));
      }
      return receipt
        ? NextResponse.json({
            id: receipt.id,
            status: receipt.status,
            merchant: receipt.merchant,
            total: receipt.total,
            errorMessage: receipt.errorMessage,
            updatedAt: receipt.updatedAt,
          })
        : notFound();
    },
    event,
  );
}

/**
 * User corrections to an extracted receipt (`parseReceiptPatch`: 400 with the field's problem, never a silent
 * drop), `{ reviewed: boolean }` on its own to mark it reviewed or not, or `{ duplicate: false }` on its own
 * for "Not a duplicate" (`true` undoes that). `items` is the whole list of lines and replaces the stored one; it needs
 * `version`, the receipt's `updatedAt` as loaded. A `version` sent without items is checked too. When the receipt was
 * saved since, the answer is 409 with `kind: "changed"`. Only human-correctable fields are
 * accepted: never status, confidence, ownership or the raw extraction. Members may edit only their own uploads
 * (enforced in ReceiptRepo). A review, a correction or "Not a duplicate" also answers `next`: the id of the next receipt the caller
 * can review, or null when none is left.
 */
export const PATCH = withRequestEvent(
  { event: "receipt.update", route: "/api/receipts/[id]" },
  update,
);

/** Left out when it can't be read: the change itself was saved, so the request must not fail. */
const withNext = (id: string, scope: ReceiptScope) =>
  Effect.flatMap(ReceiptRepo, (repo) => repo.nextToReview(id, scope)).pipe(
    Effect.map((next): { next?: string | null } => ({ next })),
    Effect.orElseSucceed((): { next?: string | null } => ({})),
  );

async function update(request: Request, { params }: Params, event: WideEvent) {
  const forbidden = crossOriginResponse(request);
  if (forbidden) return forbidden;
  const scope = await getActiveScope();
  if (!scope) return jsonError(401, "Unauthorized");
  annotateCaller(event, { scope });
  const refused = readOnlyRefusal(scope);
  if (refused) return refused;

  const { id } = await params;
  event.receipt_id = id;
  const read = await readJson(request, z.record(z.string(), z.unknown()), MAX_RECEIPT_JSON_BYTES);
  if ("response" in read) return read.response;
  const body = read.data;

  if ("reviewed" in body) {
    const { reviewed, ...rest } = body;
    if (typeof reviewed !== "boolean") return jsonError(400, "reviewed must be true or false");
    if (Object.keys(rest).length > 0) return jsonError(400, "Send reviewed on its own");
    event.flags = { reviewed };
    return runRoute(
      Effect.gen(function* () {
        const repo = yield* ReceiptRepo;
        if (!(yield* repo.setReviewed(id, scope, reviewed))) return null;
        return reviewed ? yield* withNext(id, scope) : {};
      }),
      (saved) => (saved ? NextResponse.json({ ok: true, ...saved }) : notFound()),
      event,
    );
  }

  if ("duplicate" in body) {
    const { duplicate, ...rest } = body;
    if (typeof duplicate !== "boolean") return jsonError(400, "duplicate must be true or false");
    if (Object.keys(rest).length > 0) return jsonError(400, "Send duplicate on its own");
    event.flags = { duplicate };
    return runRoute(
      Effect.gen(function* () {
        const repo = yield* ReceiptRepo;
        if (!(yield* repo.setDuplicateDismissed(id, scope, !duplicate))) return null;
        return duplicate ? {} : yield* withNext(id, scope);
      }),
      (saved) => (saved ? NextResponse.json({ ok: true, ...saved }) : notFound()),
      event,
    );
  }

  const parsed = parseReceiptPatch(body);
  if ("error" in parsed) return jsonError(400, parsed.error);
  const { patch, ...save } = parsed;
  const limited = await refuseOverLimit(
    `receipt-save:${scope.userId}`,
    SAVES_PER_MINUTE,
    "Too many saves at once. Wait a minute and try again.",
    event,
  );
  if (limited) return limited;

  // Which fields changed, never their values. The repository counts the changed lines (`receipt_edit`).
  event.flags = Object.fromEntries(
    Object.entries(patch).flatMap(([key, value]) => (value === undefined ? [] : [[key, true]])),
  );
  return runRoute(
    Effect.gen(function* () {
      const repo = yield* ReceiptRepo;
      const version = yield* repo.update(id, scope, patch, save);
      return version && { version, ...(yield* withNext(id, scope)) };
    }),
    (saved) => (saved ? NextResponse.json({ ok: true, ...saved }) : goneWhileEditing()),
    event,
  );
}

/**
 * Deletes the receipt. Its stored file goes with the `storage.delete` job the delete enqueued,
 * started after the response (the next drain runs it otherwise). Members may delete only their
 * own uploads. `403` with the code `STEP_UP_REQUIRED` when it needs a recent check
 * (`confirmedDelete`).
 */
export const DELETE = withRequestEvent(
  { event: "receipt.delete", route: "/api/receipts/[id]" },
  remove,
);

async function remove(request: Request, { params }: Params, event: WideEvent) {
  const forbidden = crossOriginResponse(request);
  if (forbidden) return forbidden;
  const session = await getSession();
  const scope = session && (await getActiveScope(session));
  if (!session || !scope) return jsonError(401, "Unauthorized");
  annotateCaller(event, { scope });
  const refused = readOnlyRefusal(scope);
  if (refused) return refused;
  const { id } = await params;
  event.receipt_id = id;
  return runRoute(
    confirmedDelete(session, 1, (checked) => deleteReceipt({ receiptId: id, scope, checked })),
    ({ jobId, breakdown }) => {
      event.counts = {
        deleted: 1,
        failed: breakdown.failed,
        needs_review: breakdown.needsReview,
        recent: breakdown.recent,
      };
      if (jobId) {
        event.job_id = jobId;
        after(() => kickJob(jobId, { request_id: event.request_id, trigger: "delete" }));
      }
      return NextResponse.json({ ok: true });
    },
    event,
  );
}
