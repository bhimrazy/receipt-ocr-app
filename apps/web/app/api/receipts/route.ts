import {
  EXTRACTION_FAILED_MESSAGE,
  findUploadReplay,
  ingestIdempotent,
  type UploadReplay,
  isUuidV4,
  MAX_UPLOAD_BYTES,
  Ocr,
  PRIORITY_BULK,
  PRIORITY_INTERACTIVE,
  type ReceiptExtractResult,
  sniffMediaType,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import { after, NextResponse } from "next/server";
import {
  annotateCaller,
  crossOriginResponse,
  discardBody,
  jsonError,
  readFormData,
  runRoute,
  withRequestEvent,
} from "@/lib/http";
import { UPLOAD_ID_HEADER, WORKSPACE_HEADER } from "@/lib/capture/upload-request";
import { drainJobs, ROUTE_BUDGET_MS, runJobNow } from "@/lib/jobs";
import type { WideEvent } from "@/lib/log";
import { enforceUploadQuota } from "@/lib/quota";
import { getActiveScope, getSession } from "@/lib/session";
import { readOnlyRefusal } from "@/lib/read-only";
import { refuseOverLimit } from "@/lib/user-rate-limit";
import { imageFields, readUploadInfo } from "@/lib/upload-telemetry";

/**
 * Long enough for `after()` to run the queue through a receipt's automatic
 * retries (about 10 s, 20 s, 40 s of backoff). Until a worker or drain route
 * exists, this request is what runs the job.
 */
export const maxDuration = 300;

/**
 * Uploads per user per minute that get their body read, accepted or refused. The plan's scan
 * limits only count accepted files; this also bounds the refused ones. Far above a full batch
 * (20 files, 2 at a time), so only a loop reaches it.
 */
const UPLOAD_READS_PER_MINUTE = 120;

const UPLOAD_WORKSPACE_CHANGED =
  "You switched workspace in another tab. Reload this page to upload to the workspace you're in now.";
const workspaceChanged = () =>
  NextResponse.json({ error: UPLOAD_WORKSPACE_CHANGED, kind: "workspace" }, { status: 409 });

/** Marks "no earlier upload with this id": the request goes on. */
const PROCEED = new Response(null);

export const POST = withRequestEvent({ event: "receipt.upload", route: "/api/receipts" }, upload);

async function upload(request: Request, _context: unknown, event: WideEvent) {
  const startedAt = Date.now();
  const requestId = event.request_id ?? crypto.randomUUID();

  const forbidden = crossOriginResponse(request);
  if (forbidden) return discardBody(request, forbidden);

  // Session and workspace come before the body: an anonymous client must not
  // make the server buffer up to MAX_UPLOAD_BYTES (security audit L1).
  const session = await getSession();
  if (!session) return discardBody(request, jsonError(401, "Unauthorized"));
  const scope = await getActiveScope(session);
  annotateCaller(event, { session, scope });
  if (!scope) {
    return discardBody(
      request,
      jsonError(409, "No active workspace. Pick or create one before uploading."),
    );
  }
  const refused = readOnlyRefusal(scope);
  if (refused) return discardBody(request, refused);
  // Optional, here or in the form: older clients and the load test send none, and then the
  // session's workspace counts.
  const shownHeader = request.headers.get(WORKSPACE_HEADER);
  if (shownHeader && shownHeader !== scope.organizationId) {
    return discardBody(request, workspaceChanged());
  }

  // Optional: older clients and the load test send none, and the server makes the receipt's id.
  // Lowercase, so the id in the object key matches the sweep's key pattern.
  const uploadId = request.headers.get(UPLOAD_ID_HEADER)?.toLowerCase() ?? undefined;
  if (uploadId !== undefined && !isUuidV4(uploadId)) {
    return discardBody(request, jsonError(400, "Invalid upload id"));
  }
  if (uploadId) {
    // A retry is answered before the body is read, and before the quota and OCR checks: it was
    // accepted, and counted, the first time.
    const answer = await runRoute(
      findUploadReplay(scope, uploadId),
      (replay) => (replay ? replayResponse(replay, requestId, event) : PROCEED),
      event,
    );
    if (answer !== PROCEED) return discardBody(request, answer);
  }

  const limited = await refuseOverLimit(
    `upload:${scope.userId}`,
    UPLOAD_READS_PER_MINUTE,
    "Too many uploads at once. Wait a minute and try again.",
    event,
  );
  if (limited) return discardBody(request, limited);

  const form = await readFormData(request, MAX_UPLOAD_BYTES);
  if (form instanceof Response) return form;
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(400, "A receipt file is required");
  const shownWorkspace = form.get("organizationId");
  if (typeof shownWorkspace === "string" && shownWorkspace !== scope.organizationId) {
    return workspaceChanged();
  }
  const mode = form.get("mode") === "queued" ? "queued" : "instant";
  event.mode = mode;
  Object.assign(event, readUploadInfo(form));
  const body = new Uint8Array(await file.arrayBuffer());
  // The type sniffed from the bytes, from the upload allowlist; never the client's `file.type`.
  event.file = {
    size_bytes: file.size,
    media_type: sniffMediaType(body) ?? "unsupported",
    ...imageFields(body),
  };
  // Check quota and OCR config first, so nothing is stored for an upload that can't be scanned.
  const ingest = enforceUploadQuota(scope).pipe(
    Effect.tap(({ plan }) => void (event.plan = plan)),
    Effect.tap(() => Effect.flatMap(Ocr, (ocr) => ocr.ready)),
    Effect.flatMap(({ limits }) =>
      ingestIdempotent({
        scope,
        fileName: file.name,
        body,
        limits,
        receiptId: uploadId,
        // A batch shouldn't hold up anyone's single upload.
        priority: mode === "queued" ? PRIORITY_BULK : PRIORITY_INTERACTIVE,
      }),
    ),
  );
  const jobContext = { request_id: requestId, trigger: "upload" };
  // Runs queued work (this upload, its retries, anything else due) after the response.
  const drainAfter = (jobId: string) =>
    after(() => drainJobs(startedAt + ROUTE_BUDGET_MS, jobContext, [jobId]));

  if (mode === "queued") {
    return runRoute(
      ingest,
      (ingested) => {
        if (ingested.replayed) return replayResponse(ingested, requestId, event);
        const receiptId = ingested.receipt.id;
        event.receipt_id = receiptId;
        event.outcome = "queued";
        event.job_id = ingested.jobId;
        // The job runs after the response; the client polls GET /api/receipts/:id.
        drainAfter(ingested.jobId);
        return NextResponse.json(
          { receiptId, status: "processing", requestId, timings: ingested.timings },
          { status: 202 },
        );
      },
      event,
    );
  }

  return runRoute(
    Effect.gen(function* () {
      const ingested = yield* ingest;
      if (ingested.replayed) return { ingested, run: null };
      event.receipt_id = ingested.receipt.id;
      event.job_id = ingested.jobId;
      // The first attempt runs in the request; retries, if it needs any, after the response.
      const run = yield* runJobNow(ingested.jobId, jobContext);
      return { ingested, run };
    }),
    ({ ingested, run }) => {
      if (ingested.replayed) return replayResponse(ingested, requestId, event);
      const receiptId = ingested.receipt.id;
      // Model, tokens and cost are on the attempt's `job.attempt` event.
      const result = run?.result as ReceiptExtractResult | undefined;
      if (run?.outcome === "succeeded" && result?.kind === "completed") {
        event.outcome = "success";
        event.status_code = 200;
        return NextResponse.json({
          receiptId,
          status: "completed",
          requestId,
          timings: ingested.timings,
        });
      }
      // The upload itself succeeded: an extraction failure is reported as the
      // receipt's state (failed, retryable), not as a failed request.
      if (run?.outcome === "dead") {
        event.outcome = "error";
        event.status_code = 200;
        event.error = { type: "ExtractionFailed", kind: run.errorKind };
        return NextResponse.json({
          receiptId,
          status: "failed",
          requestId,
          message: EXTRACTION_FAILED_MESSAGE,
        });
      }
      // Retrying after backoff, or not claimable yet: the client polls.
      event.outcome = "queued";
      event.status_code = 202;
      if (run?.errorKind) event.error = { type: "ExtractionRetrying", kind: run.errorKind };
      drainAfter(ingested.jobId);
      return NextResponse.json(
        { receiptId, status: "processing", requestId, timings: ingested.timings },
        { status: 202 },
      );
    },
    event,
  );
}

/** The receipt an earlier request made, in the shape of a first success; its job is not touched. */
function replayResponse(replay: UploadReplay, requestId: string, event: WideEvent) {
  event.receipt_id = replay.receiptId;
  event.outcome = "replayed";
  const settled = replay.status === "completed" || replay.status === "failed";
  return NextResponse.json({
    receiptId: replay.receiptId,
    status: settled ? replay.status : "processing",
    requestId,
  });
}
