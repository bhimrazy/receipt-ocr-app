-- Hand-edited: the SET LOCAL lines and the comments. Indexes for the daily purge's range scans (#293), the set-null
-- each session delete runs on step_up_events, and the set-null on three foreign keys to "user". Built inline, not
-- CONCURRENTLY: drizzle-kit runs every pending file in one transaction, and every table here is small before launch.
-- CREATE INDEX takes SHARE on its table (reads go on, writes wait for the build); lock_timeout makes it give up
-- rather than queue behind sign-ins. Past about 1M rows, build by hand CONCURRENTLY instead (runbook).
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
CREATE INDEX "billing_subscriptions_user_id_idx" ON "billing_subscriptions" USING btree ("user_id") WHERE user_id is not null;--> statement-breakpoint
CREATE INDEX "receipt_group_members_added_by_idx" ON "receipt_group_members" USING btree ("added_by") WHERE added_by is not null;--> statement-breakpoint
CREATE INDEX "receipt_groups_created_by_idx" ON "receipt_groups" USING btree ("created_by") WHERE created_by is not null;--> statement-breakpoint
CREATE INDEX "step_up_events_session_id_idx" ON "step_up_events" USING btree ("session_id") WHERE session_id is not null;--> statement-breakpoint
CREATE INDEX "step_up_events_created_at_idx" ON "step_up_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "invitation_expires_at_idx" ON "invitation" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "verification_expires_at_idx" ON "verification" USING btree ("expires_at");