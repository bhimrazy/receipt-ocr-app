"use server";

import { hitRateLimit } from "@receipt-ocr/core";
import { headers } from "next/headers";
import { runtime } from "./runtime";
import { getActiveScope } from "./session";
import { noteActionCaller } from "./telemetry/action-caller";
import { productEventsOn, track } from "./telemetry/analytics";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Single-receipt exports one person can record per minute, far above what the button sends. */
const EXPORTS_PER_MINUTE = 30;

/**
 * The signed-in user an event is about, or null: analytics off, signed out, an admin signed in
 * as someone, or over the limit for `key`.
 */
async function countedUser(key: string, windowMs: number, max: number) {
  if (!productEventsOn()) return null;
  const scope = await getActiveScope().catch(() => null);
  if (!scope || scope.impersonatedBy) return null;
  const { allowed } = await runtime
    .runPromise(hitRateLimit(`${key}:${scope.userId}`, windowMs, max))
    .catch(() => ({ allowed: false }));
  if (!allowed) return null;
  await noteActionCaller(scope);
  return scope;
}

/**
 * Records a receipt page's Export CSV as `csv_exported { source: "receipt" }`. The browser
 * builds that file itself, so no request shows it. Never throws.
 */
export async function recordReceiptExported(): Promise<void> {
  const scope = await countedUser("receipt-export", MINUTE_MS, EXPORTS_PER_MINUTE);
  if (!scope) return;
  track({
    name: "csv_exported",
    userId: scope.userId,
    workspaceId: scope.organizationId,
    props: { count: 1, source: "receipt" },
  });
}

/**
 * Records that someone used the signed-in app today, as `app_opened`: the first call of each UTC
 * day per user counts, on whichever device. Nothing for a browser that sends Global Privacy
 * Control or Do Not Track. Never throws.
 */
export async function recordAppOpened(standalone: boolean): Promise<void> {
  if (typeof standalone !== "boolean") return;
  const sent = await headers();
  if (sent.get("sec-gpc") === "1" || sent.get("dnt") === "1") return;
  const day = new Date().toISOString().slice(0, 10);
  const scope = await countedUser(`app-opened:${day}`, DAY_MS, 1);
  if (!scope) return;
  track({
    name: "app_opened",
    userId: scope.userId,
    workspaceId: scope.organizationId,
    props: { standalone },
  });
}
