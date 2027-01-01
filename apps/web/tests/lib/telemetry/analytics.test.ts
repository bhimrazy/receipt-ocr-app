import { addEventSink, setFlushScheduler, type EventRecord } from "@receipt-ocr/core/telemetry";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkEvent,
  fromRecord,
  setProductEventSender,
  signUpMethod,
  track,
  type ProductEvent,
} from "@/lib/telemetry/analytics";

const record = (fields: Record<string, unknown>): EventRecord => ({
  timestamp: "2026-11-08T00:00:00.000Z",
  level: "info",
  event: "x",
  ...fields,
});

afterEach(() => setProductEventSender(undefined));

describe("checkEvent (the allowlist)", () => {
  it("keeps only known props of the right kind", () => {
    expect(
      checkEvent({
        name: "receipt_uploaded",
        userId: "u_1",
        workspaceId: "org_1",
        props: { mode: "instant", plan: "free", email: "jane@example.com", merchant: "Dr Smith" },
      }),
    ).toEqual({
      name: "receipt_uploaded",
      userId: "u_1",
      workspaceId: "org_1",
      // A plain prop as well: `groups` needs PostHog's paid group analytics.
      props: { mode: "instant", plan: "free", workspace_id: "org_1" },
    });
    expect(
      checkEvent({ name: "csv_exported", userId: "u_1", props: { count: "12" } })?.props,
    ).toEqual({});
    expect(
      checkEvent({ name: "signed_up", userId: "u_1", props: { method: "jane doe" } })?.props,
    ).toEqual({});
  });

  it("refuses unknown events and ids that aren't opaque ids", () => {
    expect(checkEvent({ name: "page_viewed" as never, userId: "u_1" })).toBeNull();
    expect(checkEvent({ name: "toString" as never, userId: "u_1" })).toBeNull();
    expect(checkEvent({ name: "signed_up", userId: "jane@example.com" })).toBeNull();
    expect(
      checkEvent({ name: "signed_up", userId: "u_1", workspaceId: "Bhim's receipts" }),
    ).toBeNull();
  });
});

describe("fromRecord", () => {
  it("maps uploads, exports and quota rejections from request events", () => {
    const base = { unit: "request", user_id: "u_1", organization_id: "org_1" };
    expect(
      fromRecord(
        record({
          ...base,
          event: "receipt.upload",
          status_code: 202,
          mode: "queued",
          plan: "free",
          size_choice: "smaller",
        }),
      ),
    ).toMatchObject({
      name: "receipt_uploaded",
      props: { mode: "queued", plan: "free", size_choice: "smaller" },
    });
    expect(
      fromRecord(record({ ...base, event: "receipt.export", status_code: 200, count: 12 })),
    ).toMatchObject({ name: "csv_exported", props: { count: 12, source: "list" } });
    const quota = (kind: string, flags?: Record<string, boolean>) =>
      fromRecord(
        record({
          ...base,
          event: "receipt.retry",
          status_code: 429,
          outcome: "QuotaExceeded",
          plan: "free",
          error: { type: "QuotaExceeded", kind },
          ...(flags ? { flags } : {}),
        }),
      );
    expect(quota("day")).toMatchObject({
      name: "plan_limit_hit",
      props: { limit: "day", plan: "free" },
    });
    expect(quota("minute")?.props).toEqual({ limit: "minute", plan: "free" });
    expect(quota("month")?.props).toEqual({ limit: "month", plan: "free" });
    expect(quota("pool")?.props).toEqual({ limit: "pool", plan: "free" });
    expect(quota("storage")?.props).toEqual({ limit: "storage", plan: "free" });
    // The service-wide cap isn't the user's plan, and a repeat in the same minute isn't news.
    expect(quota("global")).toBeNull();
    expect(quota("day", { quota_repeat: true })).toBeNull();
    expect(fromRecord(record({ ...base, event: "receipt.upload", status_code: 500 }))).toBeNull();
    expect(fromRecord(record({ ...base, event: "receipt.poll", status_code: 200 }))).toBeNull();
  });

  it("dates an upload from the start of its request, and doesn't count a replay again", () => {
    const upload = {
      unit: "request",
      event: "receipt.upload",
      user_id: "u_1",
      status_code: 200,
      duration_ms: 4_200,
    };
    expect(fromRecord(record(upload))?.at).toEqual(new Date("2026-11-07T23:59:55.800Z"));
    expect(fromRecord(record({ ...upload, outcome: "replayed" }))).toBeNull();
  });

  it("maps a delete to how many receipts went, and sends nothing when none did", () => {
    const deleted = (fields: Record<string, unknown>) =>
      fromRecord(
        record({
          unit: "request",
          event: "receipt.delete",
          user_id: "u_1",
          organization_id: "org_1",
          status_code: 200,
          counts: { deleted: 1, failed: 1, needs_review: 0, recent: 1 },
          ...fields,
        }),
      );
    expect(deleted({})).toEqual({
      name: "receipts_deleted",
      userId: "u_1",
      workspaceId: "org_1",
      props: { count: 1, source: "receipt", failed: 1, needs_review: 0, recent: 1 },
    });
    const bulk = { event: "receipt.bulk_delete", count: 5, counts: { deleted: 3, skipped: 2 } };
    expect(deleted({ ...bulk, mode: "ids" })?.props).toMatchObject({
      count: 3,
      source: "selection",
    });
    expect(deleted({ ...bulk, mode: "filter" })?.props).toMatchObject({
      count: 3,
      source: "filter",
    });
    expect(deleted({ ...bulk, counts: { deleted: 0, skipped: 5 } })).toBeNull();
    expect(deleted({ status_code: 403, outcome: "StepUpRequired", counts: undefined })).toBeNull();
    expect(deleted({ impersonated_by: "admin_1" })).toBeNull();
  });

  it("maps a correction to the fields it changed, never their values", () => {
    const update = {
      unit: "request",
      event: "receipt.update",
      user_id: "u_1",
      organization_id: "org_1",
      status_code: 200,
    };
    const edited = (flags: Record<string, unknown>, status_code = 200) => {
      const event = fromRecord(record({ ...update, status_code, flags }));
      return event && checkEvent(event);
    };
    expect(edited({ merchant: true, receiptDate: true, total: true, extra: true })).toEqual({
      name: "receipt_edited",
      userId: "u_1",
      workspaceId: "org_1",
      props: { fields: 3, merchant: true, date: true, total: true, workspace_id: "org_1" },
    });
    // Reviewed and "not a duplicate" share the route but correct no reading.
    expect(edited({ reviewed: true })).toBeNull();
    expect(edited({ duplicate: false })).toBeNull();
    expect(edited({ total: true }, 404)).toBeNull();
    expect(edited({ total: true }, 409)).toBeNull();
  });

  it("adds how many lines a correction changed, and sends nothing when none was", () => {
    const edited = (receipt_edit: Record<string, unknown>, status_code = 200) => {
      const event = fromRecord(
        record({
          unit: "request",
          event: "receipt.update",
          user_id: "u_1",
          status_code,
          receipt_edit,
        }),
      );
      return event && checkEvent(event);
    };
    const totals = {
      totals_mismatch_before: true,
      totals_mismatch_after: false,
      lines_mismatch_before: true,
      lines_mismatch_after: false,
    };
    const lines = {
      lines_total: 7,
      lines_changed: 2,
      lines_added: 0,
      lines_removed: 1,
      lines_name: 1,
      lines_quantity: 0,
      lines_unit_price: 0,
      lines_amount: 2,
    };
    expect(edited({ ...totals, ...lines })?.props).toEqual({ fields: 0, ...totals, ...lines });
    expect(edited(totals)).toBeNull();
    expect(edited({ ...totals, ...lines }, 409)).toBeNull();
  });

  it("maps a billing event that changed a workspace's plan to plan_changed, and nothing else", () => {
    const base = {
      unit: "job_attempt",
      user_id: "u_1",
      organization_id: "org_1",
      trigger: "webhook",
    };
    expect(
      fromRecord(
        record({
          ...base,
          queue: { kind: "billing.apply_event", outcome: "succeeded" },
          billing: { outcome: "applied", plan_from: "free", plan_to: "pro" },
        }),
      ),
    ).toEqual({
      name: "plan_changed",
      userId: "u_1",
      workspaceId: "org_1",
      props: { from: "free", to: "pro" },
    });
    // Applied without a plan change (a renewal), or a retry: no event.
    expect(
      fromRecord(
        record({
          ...base,
          queue: { kind: "billing.apply_event", outcome: "succeeded" },
          billing: { outcome: "applied" },
        }),
      ),
    ).toBeNull();
    expect(
      fromRecord(
        record({
          ...base,
          queue: { kind: "billing.apply_event", outcome: "retry" },
          billing: { plan_from: "pro", plan_to: "free" },
        }),
      ),
    ).toBeNull();
  });

  it("maps finished and dead job attempts", () => {
    const base = {
      unit: "job_attempt",
      user_id: "u_1",
      organization_id: "org_1",
      trigger: "upload",
    };
    expect(
      fromRecord(
        record({
          ...base,
          queue: { outcome: "succeeded" },
          ocr: {
            model: "anthropic:claude-haiku",
            fallback: true,
            calls: 2,
            primary_failure_kind: "not-configured",
          },
          timings_ms: { "storage.get": 90, "ai.extract": 5_300 },
        }),
      ),
    ).toMatchObject({
      name: "receipt_scanned",
      props: {
        trigger: "upload",
        model: "anthropic:claude-haiku",
        fallback: true,
        calls: 2,
        reading_ms: 5_300,
        primary_failure_kind: "not-configured",
      },
    });
    const died = (kind: string) =>
      fromRecord(record({ ...base, queue: { kind, outcome: "dead", error_kind: "timeout" } }));
    expect(died("receipt.extract")).toMatchObject({
      name: "receipt_scan_failed",
      props: { error_kind: "timeout" },
    });
    expect(died("email.welcome")).toBeNull();
    expect(fromRecord(record({ ...base, queue: { outcome: "retry" } }))).toBeNull();
    // An admin re-running the job isn't the user's scan.
    for (const outcome of ["succeeded", "dead"]) {
      expect(
        fromRecord(
          record({
            ...base,
            trigger: "admin_rerun",
            queue: { kind: "receipt.extract", outcome },
            ocr: { model: "fixture" },
          }),
        ),
      ).toBeNull();
    }
  });

  it("never counts an admin impersonating a user, or events without a user", () => {
    expect(
      fromRecord(
        record({
          unit: "request",
          event: "receipt.export",
          status_code: 200,
          user_id: "u_1",
          impersonated_by: "admin_1",
        }),
      ),
    ).toBeNull();
    expect(
      fromRecord(record({ unit: "request", event: "receipt.export", status_code: 200 })),
    ).toBeNull();
  });
});

describe("track", () => {
  it("does nothing without PostHog, and sends checked events with it", () => {
    const event: ProductEvent = {
      name: "signed_up",
      userId: "u_1",
      props: { method: "github", name: "Jane" },
    };
    expect(() => track(event)).not.toThrow();
    const send = vi.fn();
    setProductEventSender(send);
    track(event);
    expect(send).toHaveBeenCalledWith({
      name: "signed_up",
      userId: "u_1",
      props: { method: "github" },
    });
  });

  it("schedules the sinks' flush, so an event outside a request's wide event still goes out", () => {
    const scheduler = vi.fn();
    const remove = addEventSink({
      write: () => {},
      flush: async () => {},
      shutdown: async () => {},
    });
    setFlushScheduler(scheduler);
    try {
      setProductEventSender(vi.fn());
      track({ name: "signed_up", userId: "u_1", props: { method: "email" } });
      expect(scheduler).toHaveBeenCalledTimes(1);
    } finally {
      setFlushScheduler(undefined);
      remove();
    }
  });

  it("never throws when the sender does", () => {
    setProductEventSender(() => {
      throw new Error("queue full");
    });
    expect(() => track({ name: "signed_up", userId: "u_1" })).not.toThrow();
  });
});

describe("signUpMethod", () => {
  it("reads the method from Better Auth's endpoint, never from user input", () => {
    expect(signUpMethod("/sign-up/email", undefined)).toBe("email");
    expect(signUpMethod("/callback/:id", "google")).toBe("google");
    expect(signUpMethod("/callback/:id", "github")).toBe("github");
    expect(signUpMethod("/callback/:id", "evil provider")).toBe("other");
    expect(signUpMethod(undefined, undefined)).toBe("other");
  });
});
