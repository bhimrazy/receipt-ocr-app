-- Hand-edited: the SET LOCAL lines, the DO block and these comments. A new, empty table (its FKs touch only "user"),
-- and the step_up_events -> session FK dropped: backups leave session data out, so a restore would fail on it. The
-- column stays as a plain audit value.
--
-- Locks: dropping the FK takes ACCESS EXCLUSIVE on step_up_events and SHARE ROW EXCLUSIVE on session (to drop its
-- trigger); the new FKs take SHARE ROW EXCLUSIVE on "user". session and "user" are written on every sign-in and session
-- refresh, so a 3 s wait timed out on staging-db. 10 s gives in-flight writes time to finish, while the app's own
-- statements (10 s statement_timeout, 15 s query timeout) that queue behind the migration still finish or fail cleanly
-- rather than hang. If it still times out, run the workflow again at a quiet time.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
SET LOCAL statement_timeout = '60s';--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger" text NOT NULL,
	"tier" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"runner_url" text,
	"object_key" text,
	"dump_bytes" bigint,
	"encrypted_bytes" bigint,
	"dump_sha256" text,
	"encrypted_sha256" text,
	"table_count" integer,
	"migration_count" integer,
	"postgres_version" integer,
	"drill_result" text,
	"failed_stage" text,
	"error_code" text,
	"expires_at" timestamp with time zone,
	"locked_until" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"deleted_by" text,
	CONSTRAINT "backup_runs_trigger_check" CHECK (trigger in ('schedule', 'manual')),
	CONSTRAINT "backup_runs_tier_check" CHECK (tier in ('daily', 'weekly', 'monthly', 'manual')),
	CONSTRAINT "backup_runs_status_check" CHECK (status in ('requested', 'running', 'succeeded', 'failed')),
	CONSTRAINT "backup_runs_drill_result_check" CHECK (drill_result in ('passed', 'failed')),
	CONSTRAINT "backup_runs_codes_check" CHECK (failed_stage ~ '^[a-z_]{1,30}$' and error_code ~ '^[a-z0-9_.-]{1,60}$')
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- By lookup, not by name: a database whose constraint got another name (an older migration, a hand fix) still loses
-- it, and one that has none is left as it is.
DO $$
DECLARE fk record;
BEGIN
  FOR fk IN
    SELECT c.conname FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f' AND c.conrelid = 'public.step_up_events'::regclass
      AND c.confrelid = 'public.session'::regclass AND a.attname = 'session_id'
  LOOP
    EXECUTE format('ALTER TABLE public.step_up_events DROP CONSTRAINT %I', fk.conname);
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_deleted_by_user_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_runs_requested_at_idx" ON "backup_runs" USING btree ("requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_runs_one_live_idx" ON "backup_runs" USING btree ((true)) WHERE status in ('requested', 'running');--> statement-breakpoint
CREATE INDEX "backup_runs_requested_by_idx" ON "backup_runs" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "backup_runs_deleted_by_idx" ON "backup_runs" USING btree ("deleted_by");