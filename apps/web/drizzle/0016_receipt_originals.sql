-- Hand-edited: the SET LOCAL lines and these comments. A new, empty table that only new code reads, so it is safe to
-- run before the deploy. Adding the foreign key takes SHARE ROW EXCLUSIVE on receipts (reads go on, writes wait) for
-- the moment it takes on an empty table; lock_timeout makes it give up rather than queue behind uploads. The key has
-- no cascade on purpose: deleting a receipt fails while its original is still recorded, so no path can drop the row
-- and leave the file.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
SET LOCAL statement_timeout = '60s';--> statement-breakpoint
CREATE TABLE "receipt_originals" (
	"receipt_id" uuid PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"corners" jsonb NOT NULL,
	"rotation" smallint NOT NULL,
	"filter" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_originals_size_check" CHECK (bytes > 0 and width > 0 and height > 0),
	CONSTRAINT "receipt_originals_rotation_check" CHECK (rotation in (0, 90, 180, 270))
);
--> statement-breakpoint
ALTER TABLE "receipt_originals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "receipt_originals" ADD CONSTRAINT "receipt_originals_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_originals_created_at_idx" ON "receipt_originals" USING btree ("created_at");