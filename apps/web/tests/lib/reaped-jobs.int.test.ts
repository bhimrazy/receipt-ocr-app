/**
 * A job whose worker died on its last attempt, reaped by another request's tick: the logs and the
 * Sentry sink must both get it. Skipped unless INTEGRATION=1; needs DATABASE_URL.
 */
import { addEventSink, type EventRecord } from "@receipt-ocr/core/telemetry";
import { createDb, eq, jobs } from "@receipt-ocr/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { kickJob } from "@/lib/jobs";
import { logIssues } from "@/lib/telemetry/sentry-log-issues";

vi.mock("server-only", () => ({}));

const id = crypto.randomUUID();

describe.skipIf(process.env.INTEGRATION !== "1")("a job reaped on its last attempt", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  afterAll(() => db.delete(jobs).where(eq(jobs.id, id)));

  it("opens the same Sentry issue as any other dead job, with no payload in the event", async () => {
    await db.insert(jobs).values({
      id,
      kind: "email.contact-reply",
      state: "running",
      payload: { to: "jane.doe@example.test" },
      attempts: 5,
      maxAttempts: 5,
      lockedBy: "crashed",
      lockedUntil: new Date(Date.now() - 60_000),
    });
    const records: EventRecord[] = [];
    const remove = addEventSink({
      write: (record) => void records.push(record),
      flush: async () => {},
      shutdown: async () => {},
    });
    await kickJob(crypto.randomUUID(), { trigger: "poll" }).finally(remove);

    const deaths = records.filter((record) => record.job_id === id);
    expect(deaths).toHaveLength(1);
    expect(deaths[0]).toMatchObject({ level: "error", event: "job.attempt", outcome: "dead" });
    expect(deaths[0]).not.toHaveProperty("dropped_fields");
    expect(logIssues(deaths[0]!)).toMatchObject([
      {
        name: "job_dead:email.contact-reply:lease-expired",
        fingerprint: ["job_dead", "email.contact-reply", "lease-expired"],
      },
    ]);
    expect(JSON.stringify(records)).not.toContain("jane");
  });
});
