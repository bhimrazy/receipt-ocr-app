-- Hand-edited: the SET LOCAL lines and these comments. A new, empty table (its FKs touch only "user"), and the
-- step_up_events -> session FK dropped: backups leave session data out, so a restore would fail on it. The column
-- stays as a plain audit value. Both are catalog changes with brief locks.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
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
ALTER TABLE "step_up_events" DROP CONSTRAINT "step_up_events_session_id_session_id_fk";
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_deleted_by_user_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_runs_requested_at_idx" ON "backup_runs" USING btree ("requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_runs_one_live_idx" ON "backup_runs" USING btree ((true)) WHERE status in ('requested', 'running');--> statement-breakpoint
CREATE INDEX "backup_runs_requested_by_idx" ON "backup_runs" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "backup_runs_deleted_by_idx" ON "backup_runs" USING btree ("deleted_by");