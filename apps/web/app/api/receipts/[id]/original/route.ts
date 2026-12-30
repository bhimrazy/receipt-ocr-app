import {
  keepOriginal,
  originalEditSchema,
  originalWanted,
  sniffMediaType,
} from "@receipt-ocr/core";
import { MAX_ORIGINAL_BYTES } from "@receipt-ocr/core/upload-limits";
import { NextResponse } from "next/server";
import { ORIGINAL_EDIT_FIELD } from "@/lib/capture/original-photo";
import { WORKSPACE_HEADER } from "@/lib/capture/upload-request";
import {
  annotateCaller,
  crossOriginResponse,
  discardBody,
  jsonError,
  readFormData,
  runRoute,
  withRequestEvent,
} from "@/lib/http";
import type { WideEvent } from "@/lib/log";
import { readOnlyRefusal } from "@/lib/read-only";
import { getActiveScope } from "@/lib/session";
import { imageFields } from "@/lib/upload-telemetry";
import { refuseOverLimit } from "@/lib/user-rate-limit";

type Params = { params: Promise<{ id: string }> };

/** Three full batches; the browser sends them one at a time. */
const ORIGINALS_PER_MINUTE = 60;

/** Marks "this one would be kept": the request goes on. */
const PROCEED = new Response(null);

/**
 * Keeps the full photo behind an edited receipt while the admin setting applies (`keepOriginal`).
 * Sent in the background after the receipt, so the browser ignores every answer: 201 when it was
 * stored, 204 when there was one already, 403 when the setting doesn't apply.
 */
export const POST = withRequestEvent(
  { event: "receipt.original", route: "/api/receipts/[id]/original" },
  keep,
);

const answer = (outcome: "kept" | "exists" | "off", event: WideEvent) => {
  event.outcome = outcome;
  return outcome === "off"
    ? jsonError(403, "Not available")
    : new NextResponse(null, { status: outcome === "kept" ? 201 : 204 });
};

async function keep(request: Request, { params }: Params, event: WideEvent) {
  const forbidden = crossOriginResponse(request);
  if (forbidden) return discardBody(request, forbidden);
  const scope = await getActiveScope();
  if (!scope) return discardBody(request, jsonError(401, "Unauthorized"));
  annotateCaller(event, { scope });
  const refused = readOnlyRefusal(scope);
  if (refused) return discardBody(request, refused);
  const shown = request.headers.get(WORKSPACE_HEADER);
  if (shown && shown !== scope.organizationId) {
    return discardBody(request, jsonError(409, "The workspace changed"));
  }

  const { id } = await params;
  event.receipt_id = id;
  const early = await runRoute(
    originalWanted(id, scope),
    (wanted) => (wanted === "wanted" ? PROCEED : answer(wanted, event)),
    event,
  );
  if (early !== PROCEED) return discardBody(request, early);
  const limited = await refuseOverLimit(
    `original:${scope.userId}`,
    ORIGINALS_PER_MINUTE,
    "Too many uploads at once. Wait a minute and try again.",
    event,
  );
  if (limited) return discardBody(request, limited);

  const form = await readFormData(request, MAX_ORIGINAL_BYTES);
  if (form instanceof Response) return form;
  const file = form.get("file");
  const edit = originalEditSchema.safeParse(jsonOf(form.get(ORIGINAL_EDIT_FIELD)));
  if (!(file instanceof File) || !edit.success) return jsonError(400, "Invalid upload");
  const body = new Uint8Array(await file.arrayBuffer());
  event.file = {
    size_bytes: body.byteLength,
    media_type: sniffMediaType(body) ?? "unsupported",
    ...imageFields(body),
  };
  return runRoute(
    keepOriginal({ receiptId: id, scope, body, edit: edit.data }),
    (outcome) => answer(outcome, event),
    event,
  );
}

function jsonOf(value: FormDataEntryValue | null): unknown {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
