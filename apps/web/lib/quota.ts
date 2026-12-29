import "server-only";
import {
  annotateEvent,
  checkQuota,
  enforceQuota,
  nextUtcMidnight,
  quotaLimits,
  ReceiptRepo,
  workspacePlan,
  type UsageSubject,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import { cache } from "react";
import type { Usage } from "@/components/usage-meter";
import { getCurrentPlan } from "./plan-limits";
import { runtime } from "./runtime";
import { requireActiveScope } from "./session";

/**
 * Effect for routes: fails with QuotaExceeded when the user, the workspace or
 * the service is out of room, before anything is stored. Reads the
 * workspace's plan fresh from the database; returns its id for logs and the
 * limits that ingest and retry enforce again under the quota lock.
 */
export const enforceUploadQuota = (subject: UsageSubject) =>
  Effect.flatMap(workspacePlan(subject.organizationId), ({ plan, policy }) => {
    const limits = quotaLimits(plan, policy);
    // Before the check, so a refusal's event names the plan whose limit was hit.
    return annotateEvent({ plan }).pipe(
      Effect.zipRight(enforceQuota(subject, limits)),
      Effect.as({ plan, limits }),
    );
  });

export type UsageSummary = Usage;

/**
 * The usage meter for the active workspace, for its plan's scope and period, and its storage.
 * Deduplicated per request. Windows are UTC.
 */
export const getUsageSummary = cache(async (): Promise<UsageSummary> => {
  const scope = await requireActiveScope();
  const { plan, policy } = await getCurrentPlan();
  const [verdict, usedBytes] = await runtime.runPromise(
    Effect.all(
      [
        checkQuota(scope, quotaLimits(plan, policy)),
        Effect.flatMap(ReceiptRepo, (repo) => repo.storageUsed(scope.organizationId)),
      ],
      { concurrency: 2 },
    ),
  );
  const window = verdict.allowed || verdict.window === "minute" ? null : (verdict.window ?? "day");
  const opensAt = window === "month" ? verdict.resetsAt : nextUtcMidnight(new Date());
  return {
    period: verdict.period,
    scope: verdict.scope,
    used: verdict.used,
    limit: verdict.limit,
    resetsAt: verdict.resetsAt,
    ...(verdict.day ? { day: verdict.day } : {}),
    blocked: window,
    opensAt: window === null ? verdict.resetsAt : opensAt,
    storage: { usedBytes, limitBytes: policy.storageBytes },
  };
});
