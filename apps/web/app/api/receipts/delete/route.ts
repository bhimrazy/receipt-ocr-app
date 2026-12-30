import { deleteReceipts, MAX_BULK_DELETE } from "@receipt-ocr/core";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import {
  annotateCaller,
  crossOriginResponse,
  jsonError,
  runRoute,
  withRequestEvent,
} from "@/lib/http";
import { kickJob } from "@/lib/jobs";
import { readJson } from "@/lib/json-body";
import type { WideEvent } from "@/lib/log";
import { strictFiltersFromQuery, viewerZone, WORKSPACE_CHANGED } from "@/lib/receipts";
import { getActiveScope, getSession } from "@/lib/session";
import { readOnlyRefusal } from "@/lib/read-only";
import { requireStepUp, StepUpRequiredError } from "@/lib/step-up-check";

/** Room for MAX_BULK_DELETE ids. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * More than this many needs a recent "Confirm it's you". It is one page of the list at its default
 * size: ticking a page doesn't ask, and "Select all that match", offered only past a page, does.
 * A filter counts by its `expected`, since nothing is deleted unless exactly that many match.
 */
const CONFIRM_OVER = 25;

const workspace = { organizationId: z.string().min(1) };

const bodySchema = z.union([
  z.strictObject({
    ...workspace,
    ids: z
      .array(z.uuid({ error: "Receipt ids must be UUIDs." }))
      .min(1, "Choose at least one receipt.")
      .max(MAX_BULK_DELETE, `Up to ${MAX_BULK_DELETE} receipts at a time.`),
  }),
  z.strictObject({
    ...workspace,
    /** History's query string (`status=failed&q=…`): every receipt it matches. */
    filter: z.string().max(4000),
    /** How many matched when the user confirmed. */
    expected: z.number().int().min(1),
  }),
]);

/** A few seconds of row deletes, then the file clean-up job after the response. */
export const maxDuration = 60;

/**
 * Permanently deletes receipts: `{ organizationId, ids }`, or `{ organizationId, filter,
 * expected }` for everything matching History's filters. `organizationId` is the workspace
 * the selection was made in: `409` once the session's active workspace is another one.
 * Members delete only their own uploads; the rest are reported as skipped. `403` while an
 * admin impersonates, or with the code `STEP_UP_REQUIRED` for more than CONFIRM_OVER receipts
 * without a recent check. The stored files go with a `storage.delete` job, started after the
 * response.
 */
export const POST = withRequestEvent(
  { event: "receipt.bulk_delete", route: "/api/receipts/delete" },
  remove,
);

async function remove(request: Request, _context: unknown, event: WideEvent) {
  const forbidden = crossOriginResponse(request);
  if (forbidden) return forbidden;
  const session = await getSession();
  const scope = session && (await getActiveScope(session));
  if (!session || !scope) return jsonError(401, "Unauthorized");
  annotateCaller(event, { scope });
  const refused = readOnlyRefusal(scope);
  if (refused) return refused;
  const read = await readJson(request, bodySchema, MAX_BODY_BYTES);
  if ("response" in read) return read.response;
  const body = read.data;
  if (body.organizationId !== scope.organizationId) return jsonError(409, WORKSPACE_CHANGED);

  let target;
  if ("ids" in body) {
    target = { ids: body.ids };
  } else {
    const filters = strictFiltersFromQuery(body.filter);
    if (!filters) return jsonError(400, "The filters weren't recognised. Reload and try again.");
    // The zone the list counted undated receipts in, so the count matches what was confirmed.
    target = { filters: { ...filters, timeZone: await viewerZone() }, expected: body.expected };
  }
  event.mode = "ids" in body ? "ids" : "filter";
  const count = "ids" in body ? body.ids.length : body.expected;
  event.count = count;

  if (count > CONFIRM_OVER) {
    try {
      await requireStepUp(session, "receipts.delete_all");
    } catch (error) {
      if (!(error instanceof StepUpRequiredError)) throw error;
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
  }

  return runRoute(
    deleteReceipts({ scope, target }),
    ({ jobId, ...result }) => {
      event.counts = {
        deleted: result.deleted,
        skipped: result.skipped,
        not_found: result.notFound,
      };
      if (jobId) {
        event.job_id = jobId;
        after(() => kickJob(jobId, { request_id: event.request_id, trigger: "delete" }));
      }
      return NextResponse.json(result);
    },
    event,
  );
}
