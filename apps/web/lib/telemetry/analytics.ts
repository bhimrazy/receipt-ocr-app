import { scheduleFlush, type EventRecord } from "@receipt-ocr/core/telemetry";
import type { ReceiptPatch } from "@receipt-ocr/core";
import { requestLocation, type RequestLocation } from "./geo";

/**
 * Product analytics events: a closed set, keyed by an opaque user id, with
 * props from our own vocabulary only. No emails, names, receipt contents,
 * amounts, merchants, file names or URLs. Most events are projections of
 * wide events that already passed the allowlist (`fromRecord`); the rest go
 * through `track()`. Both meet the same runtime check, so a cast can't
 * smuggle a field in.
 */

type Kind = "token" | "int" | "bool" | "uuid";

const EVENTS = {
  signed_up: {
    method: "token",
    standalone: "bool",
    entry: "token",
    device_accounts: "int",
    network_sign_ups_today: "int",
    // PostHog's own property name: the browser's id, from the visitor cookie (visit-link.ts).
    $device_id: "uuid",
  },
  receipt_uploaded: { mode: "token", plan: "token", size_choice: "token" },
  receipt_scanned: {
    trigger: "token",
    model: "token",
    fallback: "bool",
    calls: "int",
    reading_ms: "int",
    primary_failure_kind: "token",
  },
  receipt_scan_failed: { trigger: "token", error_kind: "token" },
  receipt_edited: {
    fields: "int",
    merchant: "bool",
    date: "bool",
    calendar: "bool",
    category: "bool",
    currency: "bool",
    invoice_number: "bool",
    tax_id: "bool",
    subtotal: "bool",
    tax: "bool",
    tip: "bool",
    discount: "bool",
    service_charge: "bool",
    total: "bool",
    totals_mismatch_before: "bool",
    totals_mismatch_after: "bool",
    lines_mismatch_before: "bool",
    lines_mismatch_after: "bool",
    lines_total: "int",
    lines_changed: "int",
    lines_added: "int",
    lines_removed: "int",
    lines_name: "int",
    lines_quantity: "int",
    lines_unit_price: "int",
    lines_amount: "int",
  },
  csv_exported: { count: "int", source: "token" },
  receipts_deleted: {
    count: "int",
    source: "token",
    // How many of them were unread, unreviewed or added in the last 24 hours.
    failed: "int",
    needs_review: "int",
    recent: "int",
  },
  workspace_deleted: { plan: "token", receipts: "int" },
  account_deleted: { plan: "token", age: "token", receipts: "int" },
  app_opened: { standalone: "bool" },
  plan_limit_hit: { limit: "token", plan: "token" },
  plan_changed: { from: "token", to: "token" },
  install_offer: { action: "token", surface: "token", platform: "token" },
  upgrade_cta: { action: "token", surface: "token", level: "token" },
  checkout_started: { interval: "token", via: "token", level: "token" },
} as const satisfies Record<string, Record<string, Kind>>;

export type ProductEventName = keyof typeof EVENTS;

export type ProductEvent = {
  name: ProductEventName;
  /** Null for someone who just left: sent under a fresh random id, with no person in PostHog. */
  userId: string | null;
  workspaceId?: string;
  props?: Record<string, string | number | boolean | undefined>;
  /** When it happened, if that isn't when it is sent. */
  at?: Date;
  /** A PostHog visitor id whose earlier visits become this user's, linked before the event. */
  visitorId?: string;
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^[a-z0-9][a-z0-9_.:/-]{0,63}$/i;
/** posthog-js makes UUIDs for visitors and devices. */
export const VISITOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const valid = (kind: Kind, value: unknown) =>
  kind === "token" || kind === "uuid"
    ? typeof value === "string" && (kind === "token" ? TOKEN : VISITOR_ID).test(value)
    : kind === "int"
      ? Number.isInteger(value)
      : typeof value === "boolean";

/** The event as it may be sent, or null when its name or ids don't pass. Unknown props are dropped. */
export function checkEvent(event: ProductEvent): ProductEvent | null {
  const spec = EVENTS[event.name] as Record<string, Kind> | undefined;
  if (!spec || !Object.hasOwn(EVENTS, event.name)) return null;
  if (event.userId !== null && !ID.test(event.userId)) return null;
  if (event.workspaceId !== undefined && !ID.test(event.workspaceId)) return null;
  const props: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(event.props ?? {})) {
    const kind = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (kind && valid(kind, value)) props[key] = value as string | number | boolean;
  }
  // Also a plain prop: PostHog's `groups` needs the paid group-analytics add-on.
  if (event.workspaceId) props.workspace_id = event.workspaceId;
  return {
    name: event.name,
    userId: event.userId,
    ...(event.workspaceId ? { workspaceId: event.workspaceId } : {}),
    ...(event.at && Number.isFinite(event.at.getTime()) ? { at: event.at } : {}),
    ...(event.visitorId && VISITOR_ID.test(event.visitorId) ? { visitorId: event.visitorId } : {}),
    props,
  };
}

const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const num = (value: unknown) => (typeof value === "number" ? value : undefined);
const group = (value: unknown) =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** A `receipt.update` flag (`ReceiptPatch` key) to its `receipt_edited` prop. */
const EDITED_FIELDS = {
  merchant: "merchant",
  receiptDate: "date",
  receiptDateCalendar: "calendar",
  category: "category",
  currency: "currency",
  invoiceNumber: "invoice_number",
  merchantTaxId: "tax_id",
  subtotal: "subtotal",
  tax: "tax",
  tip: "tip",
  discount: "discount",
  serviceCharge: "service_charge",
  total: "total",
} as const satisfies Record<keyof ReceiptPatch, keyof (typeof EVENTS)["receipt_edited"]>;

/** When a request began: its record is stamped as it ends. */
function startOf(record: EventRecord): Date | undefined {
  return typeof record.duration_ms === "number"
    ? new Date(Date.parse(record.timestamp) - record.duration_ms)
    : undefined;
}

/**
 * The product event a finished unit of work stands for, if any. Requests an
 * admin made while impersonating never count.
 */
export function fromRecord(record: EventRecord): ProductEvent | null {
  if (record.impersonated_by) return null;
  const userId = str(record.user_id);
  if (!userId) return null;
  const workspaceId = str(record.organization_id);
  const status = typeof record.status_code === "number" ? record.status_code : undefined;
  const ok = status !== undefined && status >= 200 && status < 300;

  if (record.unit === "request") {
    // A replay is a client asking again about an upload that was already counted.
    if (record.event === "receipt.upload" && ok && record.outcome !== "replayed") {
      return {
        name: "receipt_uploaded",
        userId,
        workspaceId,
        // The scan of an instant upload is sent from inside this request, so the end is too late.
        at: startOf(record),
        props: {
          mode: str(record.mode),
          plan: str(record.plan),
          size_choice: str(record.size_choice),
        },
      };
    }
    if (record.event === "receipt.export" && ok) {
      return {
        name: "csv_exported",
        userId,
        workspaceId,
        props: { count: record.count as number | undefined, source: "list" },
      };
    }
    if ((record.event === "receipt.delete" || record.event === "receipt.bulk_delete") && ok) {
      const counts = group(record.counts);
      const count = num(counts.deleted);
      // Everything chosen was skipped or already gone.
      if (!count) return null;
      return {
        name: "receipts_deleted",
        userId,
        workspaceId,
        props: {
          count,
          source:
            record.event === "receipt.delete"
              ? "receipt"
              : record.mode === "filter"
                ? "filter"
                : "selection",
          failed: num(counts.failed),
          needs_review: num(counts.needs_review),
          recent: num(counts.recent),
        },
      };
    }
    if (record.event === "receipt.update" && ok) {
      const flags = group(record.flags);
      const edited = Object.entries(EDITED_FIELDS).flatMap(([field, prop]) =>
        flags[field] === true ? [prop] : [],
      );
      // Marking a receipt reviewed or not a duplicate goes through the same route; it corrects nothing.
      const edit = group(record.receipt_edit) as ProductEvent["props"] & object;
      if (edited.length === 0 && edit.lines_total === undefined) return null;
      return {
        name: "receipt_edited",
        userId,
        workspaceId,
        props: {
          fields: edited.length,
          ...edit,
          ...Object.fromEntries(edited.map((prop) => [prop, true])),
        },
      };
    }
    // A plan limit (the day, the month, the Free pool, the per-minute burst or storage), not the
    // service-wide cap, and not a repeat within the minute (`keepQuotaRejection` in http.ts).
    const limit = str(group(record.error).kind);
    if (
      status === 429 &&
      record.outcome === "QuotaExceeded" &&
      (limit === "day" ||
        limit === "month" ||
        limit === "pool" ||
        limit === "minute" ||
        limit === "storage") &&
      group(record.flags).quota_repeat !== true
    ) {
      return {
        name: "plan_limit_hit",
        userId,
        workspaceId,
        props: { limit, plan: str(record.plan) },
      };
    }
    return null;
  }

  // A billing event that moved a workspace between plans, attributed to the buyer.
  if (record.unit === "job_attempt" && group(record.queue).kind === "billing.apply_event") {
    const billing = group(record.billing);
    const from = str(billing.plan_from);
    const to = str(billing.plan_to);
    if (group(record.queue).outcome !== "succeeded" || !from || !to) return null;
    return { name: "plan_changed", userId, workspaceId, props: { from, to } };
  }

  // An admin re-running a user's job isn't the user scanning.
  if (record.unit === "job_attempt" && record.trigger !== "admin_rerun") {
    const queue = group(record.queue);
    const ocr = group(record.ocr);
    const trigger = str(record.trigger);
    if (queue.outcome === "succeeded" && ocr.model !== undefined) {
      return {
        name: "receipt_scanned",
        userId,
        workspaceId,
        props: {
          trigger,
          model: str(ocr.model),
          fallback: typeof ocr.fallback === "boolean" ? ocr.fallback : undefined,
          calls: typeof ocr.calls === "number" ? ocr.calls : undefined,
          reading_ms: group(record.timings_ms)["ai.extract"] as number | undefined,
          primary_failure_kind: str(ocr.primary_failure_kind),
        },
      };
    }
    if (queue.outcome === "dead" && queue.kind === "receipt.extract") {
      return {
        name: "receipt_scan_failed",
        userId,
        workspaceId,
        props: { trigger, error_kind: str(queue.error_kind) },
      };
    }
  }
  return null;
}

type Sender = (event: ProductEvent) => void;

// On globalThis: instrumentation starts PostHog, the app's bundle calls track().
const slot = globalThis as { __receiptOcrProductEvents?: Sender };

export function setProductEventSender(sender: Sender | undefined): void {
  slot.__receiptOcrProductEvents = sender;
}

/** Whether product events go anywhere: lets a caller skip work done only for them. */
export const productEventsOn = (): boolean => slot.__receiptOcrProductEvents !== undefined;

/** Sends a product event when PostHog is configured; otherwise does nothing. Never throws. */
export function track(event: ProductEvent): void {
  const send = slot.__receiptOcrProductEvents;
  if (!send) return;
  try {
    const checked = checkEvent(event);
    if (!checked) return;
    send(checked);
    // Outside a request's wide event nothing else would schedule the send.
    scheduleFlush();
  } catch {
    // Analytics never fails the work it describes.
  }
}

/**
 * The only person properties, under PostHog's own names so its location breakdowns, map and
 * internal-user filter work.
 */
type PersonProperties = {
  $geoip_country_code?: string;
  $geoip_subdivision_1_code?: string;
  $geoip_city_name?: string;
  $internal_or_test_user?: true;
};

type PersonSender = (userId: string, properties: PersonProperties) => void;

const personSlot = globalThis as {
  __receiptOcrPerson?: PersonSender;
  __receiptOcrLastPerson?: Map<string, string>;
};

export function setPersonSender(sender: PersonSender | undefined): void {
  personSlot.__receiptOcrPerson = sender;
  personSlot.__receiptOcrLastPerson = undefined;
}

// Bounds the per-instance memory of what was last sent; a reset only means one repeat send.
const MAX_REMEMBERED = 10_000;

function personProperties(
  location: RequestLocation | null,
  platformAdmin: boolean,
): PersonProperties {
  return {
    ...(location ? { $geoip_country_code: location.country } : {}),
    ...(location?.region ? { $geoip_subdivision_1_code: location.region } : {}),
    ...(location?.city ? { $geoip_city_name: location.city } : {}),
    ...(platformAdmin ? { $internal_or_test_user: true as const } : {}),
  };
}

/**
 * Records who a signed-in request came from, as person properties: where they are and, for a
 * platform admin, that they aren't a customer. PostHog copies person properties onto each event
 * as it arrives, so call this before anything that can send one. Sent only when it changed since
 * this server instance last sent it. Never throws.
 */
export function noteCaller(
  caller: { userId: string; platformAdmin?: boolean },
  headers: Headers,
): void {
  const send = personSlot.__receiptOcrPerson;
  if (!send || !ID.test(caller.userId)) return;
  try {
    const properties = personProperties(requestLocation(headers), caller.platformAdmin === true);
    const key = JSON.stringify(properties);
    const seen = (personSlot.__receiptOcrLastPerson ??= new Map());
    if (key === "{}" || seen.get(caller.userId) === key) return;
    if (seen.size >= MAX_REMEMBERED) seen.clear();
    seen.set(caller.userId, key);
    send(caller.userId, properties);
  } catch {
    // Analytics never fails the work it describes.
  }
}

/** Better Auth's endpoint path for the sign-up: `/sign-up/email` or `/callback/<provider>`. */
export function signUpMethod(path: string | undefined, provider: string | undefined): string {
  if (path?.startsWith("/sign-up/email")) return "email";
  if (provider === "google" || provider === "github") return provider;
  return "other";
}
