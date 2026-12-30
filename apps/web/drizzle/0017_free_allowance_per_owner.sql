-- Hand-edited: the SET LOCAL lines and these comments. The column is nullable with no default, so adding it changes only
-- the catalog, and old code leaves it null. ALTER TABLE takes ACCESS EXCLUSIVE on ocr_rounds and keeps it until this
-- commits, so uploads and quota reads wait while the index build scans the table once (it is small, and no row has a key
-- yet). lock_timeout makes the migration give up rather than queue behind uploads: run it again at a quiet time. New code
-- reads and writes the column, so migrate before deploying.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
ALTER TABLE "ocr_rounds" ADD COLUMN "allowance_key" text;--> statement-breakpoint
CREATE INDEX "ocr_rounds_allowance_key_created_at_idx" ON "ocr_rounds" USING btree ("allowance_key","created_at") WHERE allowance_key is not null;