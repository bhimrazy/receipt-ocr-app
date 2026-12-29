import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKUP_SCHEDULE } from "../../src/backups/policy";
import { BackupStepError, POSTGRES_IMAGES } from "../../src/backups/postgres-tools";
import {
  BACKUP_EXCLUDED_TABLE_DATA,
  failureCode,
  rowCountMismatches,
  rowCountStatement,
} from "../../src/backups/runner";

const repo = join(__dirname, "../../../..");
const read = (path: string) => readFileSync(join(repo, path), "utf8");

describe("rowCountStatement", () => {
  it("counts every table in one statement, quoting names", () => {
    const statement = rowCountStatement(["public.user", 'drizzle.odd"name']);
    expect(statement).toContain(`'public.user' as name, count(*) as n from "public"."user"`);
    expect(statement).toContain(`from "drizzle"."odd""name"`);
    expect(statement.match(/union all/g)).toHaveLength(1);
  });
});

describe("rowCountMismatches", () => {
  it("passes equal counts and empty data-excluded tables", () => {
    expect(
      rowCountMismatches(
        { "public.user": 3, "public.session": 5 },
        { "public.user": 3, "public.session": 0 },
      ),
    ).toEqual([]);
  });

  it("names tables that differ, are missing, or kept excluded data", () => {
    expect(
      rowCountMismatches(
        { "public.user": 3, "public.receipts": 1, "public.session": 5 },
        { "public.user": 2, "public.session": 5, "public.extra": 0 },
      ),
    ).toEqual(["public.extra", "public.receipts", "public.session", "public.user"]);
  });

  it("leaves out only short-lived secrets and counters", () => {
    expect(BACKUP_EXCLUDED_TABLE_DATA).toEqual([
      "public.session",
      "public.verification",
      "public.rate_limit",
      "public.app_rate_limits",
      "public.step_up_codes",
    ]);
  });
});

describe("failureCode", () => {
  it("keeps our codes, Postgres SQLSTATEs (through Drizzle's wrapper) and S3 error names", () => {
    expect(failureCode(new BackupStepError("pg_dump_failed"))).toBe("pg_dump_failed");
    const pgError = Object.assign(new Error("password authentication failed for user x"), {
      code: "28P01",
    });
    expect(failureCode(new Error("Failed query", { cause: pgError }))).toBe("db_28p01");
    const s3Error = Object.assign(new Error("The bucket does not exist"), {
      name: "NoSuchBucket",
      $metadata: { httpStatusCode: 404 },
    });
    expect(failureCode(s3Error)).toBe("s3_no_such_bucket");
  });

  it("never turns a message into a code", () => {
    expect(failureCode(new Error("connect to db.example.internal failed"))).toBe("unexpected");
    expect(failureCode(new TypeError("x"))).toBe("unexpected");
  });
});

describe("pinned to the rest of the repository", () => {
  it("runs at the workflow's cron", () => {
    expect(read(".github/workflows/db-backup.yml")).toContain(`- cron: "${BACKUP_SCHEDULE.cron}"`);
  });

  it("uses the Postgres images CI and docker-compose.yml run", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain(POSTGRES_IMAGES[17]);
    expect(ci).toContain(POSTGRES_IMAGES[18]);
    expect(read("docker-compose.yml")).toContain(POSTGRES_IMAGES[18]!.split("@")[1]);
  });

  // Dependabot bumps docker-compose.yml only, so its PR fails here until ci.yml is bumped too.
  it("runs CI on the RustFS image docker-compose.yml pins", () => {
    const images = (path: string) => new Set(read(path).match(/rustfs\/rustfs:\S+@sha256:\w+/g));
    expect(images(".github/workflows/ci.yml")).toEqual(images("docker-compose.yml"));
  });
});
