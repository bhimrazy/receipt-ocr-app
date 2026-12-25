import "server-only";
import { hitRateLimit } from "@receipt-ocr/core";
import { jsonError } from "./http";
import type { WideEvent } from "./log";
import { runtime } from "./runtime";

/** Counts one call against a per-minute limit; returns the 429 to send once it is spent. */
export async function refuseOverLimit(
  key: string,
  perMinute: number,
  error: string,
  event: WideEvent,
): Promise<Response | null> {
  const limit = await runtime.runPromise(hitRateLimit(key, 60_000, perMinute));
  if (limit.allowed) return null;
  event.outcome = "rate_limited";
  return jsonError(429, error, { "Retry-After": String(limit.retryAfterSeconds) });
}
