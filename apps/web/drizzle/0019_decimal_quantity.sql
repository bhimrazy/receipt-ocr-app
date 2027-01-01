-- Hand-edited: the SET LOCAL lines, the UPDATE and these comments. Quantities become decimals, and every whole number
-- keeps its value. Run it before the deploy: old code writes whole numbers, which fit, but new code's 1.25 doesn't fit
-- the old column.
--
-- Locks: ACCESS EXCLUSIVE on receipt_items from the first ALTER until this commits, so saving a read receipt and opening
-- one wait while the table is rewritten, its indexes rebuilt and the UPDATE runs: a moment on a small table. Other
-- queries on the table also wait behind it while it waits for its lock, so lock_timeout gives up after 3 s (a running
-- backup holds the table too). If either timeout fires, nothing is applied: run it again at a quiet time.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '30s';--> statement-breakpoint
ALTER TABLE "receipt_items" DROP CONSTRAINT "receipt_items_quantity_check";--> statement-breakpoint
ALTER TABLE "receipt_items" ALTER COLUMN "quantity" SET DATA TYPE numeric(12, 3);--> statement-breakpoint
ALTER TABLE "receipt_items" ALTER COLUMN "quantity" SET DEFAULT 1;--> statement-breakpoint
ALTER TABLE "receipt_items" ADD CONSTRAINT "receipt_items_quantity_check" CHECK (quantity > 0);--> statement-breakpoint
-- Put back the fractions the first reading had. Only where the match is certain: the receipt has as many lines as the
-- reading, each with its own position, the name at that position is the same, and the quantity is still the reading's,
-- rounded. Running it again changes nothing.
WITH readings AS MATERIALIZED (
	SELECT "id", "raw_json" -> 'items' AS items FROM "receipts" WHERE jsonb_typeof("raw_json" -> 'items') = 'array'
), printed AS (
	SELECT r."id" AS receipt_id, line.n - 1 AS position, line.item ->> 'name' AS name,
		CASE WHEN jsonb_typeof(line.item -> 'quantity') = 'number' THEN (line.item ->> 'quantity')::numeric END AS quantity
	FROM readings r
	JOIN (
		SELECT "receipt_id", count(*) AS lines FROM "receipt_items"
		GROUP BY "receipt_id" HAVING count(*) = count(DISTINCT "position")
	) stored ON stored."receipt_id" = r."id" AND stored.lines = jsonb_array_length(r.items)
	CROSS JOIN LATERAL jsonb_array_elements(r.items) WITH ORDINALITY AS line(item, n)
)
UPDATE "receipt_items" i SET "quantity" = printed.quantity
FROM printed
WHERE i."receipt_id" = printed.receipt_id AND i."position" = printed.position AND i."name" = printed.name
	AND printed.quantity BETWEEN 0.001 AND 1000000
	AND printed.quantity <> trunc(printed.quantity)
	AND i."quantity" = greatest(1, round(printed.quantity));
