-- Hand-edited: the SET LOCAL lines, the LOCK TABLE, the DELETE and these comments. The table holds only short-lived
-- counters, so the rows removed here lose at most the current window. A key with several rows keeps its highest count.
--
-- Locks: ACCESS EXCLUSIVE on rate_limit from the LOCK TABLE until this commits, so no row lands between the DELETE and
-- the index build. Better Auth reads and writes the table on every auth request, and those wait for a delete and an
-- index build on a small table. The strongest lock comes first because upgrading a weaker one can deadlock.
-- They also wait while this one waits for its lock: lock_timeout gives up after 3 s (a running backup holds the table
-- too). statement_timeout is per statement. If either fires, nothing is applied, so run it again at a quiet time.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
SET LOCAL statement_timeout = '5s';--> statement-breakpoint
LOCK TABLE "rate_limit" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DELETE FROM "rate_limit" WHERE "id" IN (
	SELECT "id" FROM (
		SELECT "id", "key", row_number() OVER (
			PARTITION BY "key" ORDER BY "count" DESC NULLS LAST, "last_request" DESC NULLS LAST, "id"
		) AS "position" FROM "rate_limit"
	) AS "ranked"
	WHERE "key" IS NULL OR "position" > 1
);--> statement-breakpoint
DROP INDEX "rate_limit_key_idx";--> statement-breakpoint
ALTER TABLE "rate_limit" ALTER COLUMN "key" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "rate_limit_key_idx" ON "rate_limit" USING btree ("key");
