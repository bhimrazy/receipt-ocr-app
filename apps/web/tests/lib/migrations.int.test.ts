/**
 * The baseline migration on a scratch database next to DATABASE_URL's: apply it
 * to an empty database, then check what drizzle cannot guarantee by itself
 * (hand-written storage parameters) and the tables, constraints and indexes the
 * code and the reset SQL rely on. Skipped unless INTEGRATION=1.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const dir = path.join(import.meta.dirname, "..", "..", "drizzle");
const scratch = `migrations_probe_${process.pid}`;
// The reset SQL in docs/deployment.md drops exactly these tables: update both together.
const tables = [
  "account",
  "admin_audit_log",
  "app_rate_limits",
  "app_settings",
  "backup_runs",
  "billing_checkouts",
  "billing_events",
  "billing_subscriptions",
  "invitation",
  "job_controls",
  "jobs",
  "member",
  "ocr_calls",
  "ocr_rounds",
  "organization",
  "passkey",
  "rate_limit",
  "receipt_group_members",
  "receipt_groups",
  "receipt_items",
  "receipt_originals",
  "receipts",
  "session",
  "step_up_codes",
  "step_up_events",
  "support_messages",
  "two_factor",
  "user",
  "verification",
];

describe.skipIf(!enabled)("baseline migration on an empty database", () => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/x");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const scratchUrl = new URL(url);
  scratchUrl.pathname = `/${scratch}`;
  const db = postgres(scratchUrl.toString(), { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.unsafe(`create database ${scratch}`);
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      await db.unsafe(readFileSync(path.join(dir, file), "utf8"));
    }
  });

  afterAll(async () => {
    await db.end();
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.end();
  });

  it("is the baseline, billing, receipt review, receipt fields, billing checkouts, billing plan, support messages, the dropped plan default, support retention, cleared OAuth tokens, the Data API grants, the app rate-limit table, the receipt duplicates, the storage cap, the backup runs, the purge indexes, the receipt originals, the Free allowance key, the unique rate-limit key and decimal quantities", () => {
    const journal = JSON.parse(readFileSync(path.join(dir, "meta", "_journal.json"), "utf8"));
    expect(journal.entries.map((e: { tag: string }) => e.tag)).toEqual([
      "0000_baseline",
      "0001_billing",
      "0002_receipt_review",
      "0003_receipt_fields",
      "0004_billing_checkouts",
      "0005_billing_plan",
      "0006_support_messages",
      "0007_billing_plan_default",
      "0008_support_retention",
      "0009_oauth_tokens",
      "0010_data_api_grants",
      "0011_app_rate_limits",
      "0012_receipt_duplicates",
      "0013_storage_cap",
      "0014_backup_runs",
      "0015_purge_indexes",
      "0016_receipt_originals",
      "0017_free_allowance_per_owner",
      "0018_rate_limit_key",
      "0019_decimal_quantity",
    ]);
  });

  it("creates every table with row-level security, and the two enum types", async () => {
    const rows = await db`select c.relname, c.relrowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by c.relname`;
    expect(rows.map((r) => r.relname)).toEqual(tables);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
    const types =
      await db`select typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and t.typtype = 'e' order by typname`;
    expect(types.map((t) => t.typname)).toEqual(["job_state", "receipt_status"]);
  });

  it("keeps the jobs storage parameters", async () => {
    const [table] = await db`select reloptions from pg_class where relname = 'jobs'`;
    expect(table?.reloptions).toContain("fillfactor=80");
    expect(table?.reloptions).toContain("autovacuum_vacuum_scale_factor=0.02");
  });

  it("keeps the check constraints", async () => {
    const rows =
      await db`select conname from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`;
    expect(rows.map((r) => r.conname).sort()).toEqual([
      "backup_runs_codes_check",
      "backup_runs_drill_result_check",
      "backup_runs_status_check",
      "backup_runs_tier_check",
      "backup_runs_trigger_check",
      "billing_events_outcome_check",
      "billing_subscriptions_interval_check",
      "billing_subscriptions_status_check",
      "jobs_attempts_check",
      "jobs_last_error_kind_check",
      "ocr_calls_status_check",
      "ocr_rounds_plan_check",
      "receipt_items_position_check",
      "receipt_items_quantity_check",
      "receipt_originals_rotation_check",
      "receipt_originals_size_check",
      "receipts_attempts_check",
      "receipts_currency_check",
      "receipts_discount_check",
      "receipts_file_bytes_check",
      "receipts_invoice_number_check",
      "receipts_merchant_tax_id_check",
      "receipts_receipt_date_calendar_check",
      "receipts_receipt_date_check",
      "receipts_service_charge_check",
      "step_up_events_method_check",
      "step_up_events_outcome_check",
      "support_messages_closed_after_created_check",
      "support_messages_closed_check",
      "support_messages_email_check",
      "support_messages_kind_check",
      "support_messages_message_check",
      "support_messages_name_check",
      "support_messages_source_check",
      "support_messages_status_check",
    ]);
    const unvalidated =
      await db`select conname from pg_constraint where contype = 'c' and not convalidated`;
    expect(unvalidated.map((r) => r.conname)).toEqual([]);
  });

  it("refuses a support message closed before it was sent", async () => {
    const insert = (closedAt: string) => db`insert into support_messages
      (submission_id, kind, source, status, name, email, message, created_at, closed_at)
      values (gen_random_uuid(), 'question', 'public', 'closed', 'Test', 'test@example.com',
        'A test question', '2026-01-02T00:00:00Z', ${closedAt})`;
    await expect(insert("2026-01-01T00:00:00Z")).rejects.toMatchObject({
      constraint_name: "support_messages_closed_after_created_check",
    });
    await expect(insert("2026-01-02T00:00:00Z")).resolves.toBeDefined();
  });

  it("refuses a subscription without a plan", async () => {
    await expect(db`insert into billing_subscriptions (provider, provider_subscription_id,
      provider_customer_id, status, price_id, provider_updated_at)
      values ('paddle', 'sub_1', 'ctm_1', 'active', 'pri_1', now())`).rejects.toMatchObject({
      code: "23502",
      column_name: "plan",
    });
  });

  it("deletes a checkout with its buyer, and with its workspace", async () => {
    await db`insert into "user" (id, name, email) values
      ('buyer', 'Test', 'buyer@example.com'), ('other', 'Test', 'other@example.com')`;
    await db`insert into organization (id, name, slug) values
      ('kept', 'Test', 'kept'), ('deleted', 'Test', 'deleted')`;
    await db`insert into billing_checkouts
      (provider, provider_transaction_id, organization_id, user_id, provider_customer_id, price_id)
      values ('paddle', 'txn_1', 'kept', 'buyer', 'ctm_1', 'pri_1'),
        ('paddle', 'txn_2', 'deleted', 'other', 'ctm_2', 'pri_1'),
        ('paddle', 'txn_3', 'kept', 'other', 'ctm_2', 'pri_1')`;
    const left = async () =>
      (
        await db`select provider_transaction_id as id from billing_checkouts
          order by provider_transaction_id`
      ).map((r) => r.id);
    await db`delete from "user" where id = 'buyer'`;
    expect(await left()).toEqual(["txn_2", "txn_3"]);
    await db`delete from organization where id = 'deleted'`;
    expect(await left()).toEqual(["txn_3"]);
  });

  it("keeps the partial and expression indexes the queue, groups and purges rely on", async () => {
    const rows = await db`select indexname, indexdef from pg_indexes where schemaname = 'public'`;
    const def = (name: string) => rows.find((r) => r.indexname === name)?.indexdef ?? "";
    expect(def("jobs_idempotency_idx")).toMatch(/UNIQUE.*WHERE/);
    expect(def("jobs_receipt_live_idx")).toMatch(/UNIQUE.*WHERE/);
    expect(def("jobs_runnable_idx")).toMatch(/WHERE/);
    expect(def("jobs_running_idx")).toMatch(/WHERE/);
    expect(def("receipt_groups_org_name_idx")).toMatch(/UNIQUE.*lower/);
    expect(def("ocr_calls_receipt_round_attempt_step_idx")).toMatch(/UNIQUE/);
    expect(def("ocr_calls_receipt_round_step_idx")).toBe("");
    expect(def("rate_limit_key_idx")).toMatch(/UNIQUE.*\(key\)$/);
    // One stored row per provider event and per provider subscription; one checkout per transaction and subscription.
    expect(def("billing_events_provider_event_idx")).toMatch(
      /UNIQUE.*\(provider, provider_event_id\)/,
    );
    expect(def("billing_subscriptions_provider_id_idx")).toMatch(
      /UNIQUE.*\(provider, provider_subscription_id\)/,
    );
    expect(def("billing_checkouts_provider_transaction_idx")).toMatch(
      /UNIQUE.*\(provider, provider_transaction_id\)/,
    );
    expect(def("billing_checkouts_provider_subscription_idx")).toMatch(
      /UNIQUE.*\(provider, provider_subscription_id\)/,
    );
    // A retried support form submission stores one message.
    expect(def("support_messages_submission_idx")).toMatch(/UNIQUE.*\(submission_id\)/);
    expect(def("support_messages_retention_idx")).toContain(
      "(COALESCE(closed_at, GREATEST(created_at, updated_at)))",
    );
    expect(def("step_up_codes_expires_idx")).toMatch(/\(expires_at\)$/);
    for (const index of [
      "session_expires_at_idx",
      "invitation_expires_at_idx",
      "verification_expires_at_idx",
    ]) {
      expect(def(index)).toMatch(/\(expires_at\)$/);
    }
    expect(def("step_up_events_created_at_idx")).toMatch(/\(created_at\)$/);
    // The set-null on the user foreign keys an account deletion walks.
    for (const [index, column] of [
      ["receipt_group_members_added_by_idx", "added_by"],
      ["receipt_groups_created_by_idx", "created_by"],
      ["billing_subscriptions_user_id_idx", "user_id"],
    ]) {
      expect(def(index!)).toMatch(new RegExp(`\\(${column}\\) WHERE \\(${column} IS NOT NULL\\)$`));
    }
    expect(def("step_up_events_session_id_idx")).toBe("");
  });

  it("types receipt_date as a date with a workspace index, and indexes the foreign keys deletes walk", async () => {
    const [column] =
      await db`select data_type from information_schema.columns where table_name = 'receipts' and column_name = 'receipt_date'`;
    expect(column?.data_type).toBe("date");
    const rows = await db`select indexname, indexdef from pg_indexes where schemaname = 'public'`;
    const def = (name: string) => rows.find((r) => r.indexname === name)?.indexdef ?? "";
    expect(def("receipts_org_receipt_date_idx")).toContain("(organization_id, receipt_date)");
    expect(def("receipts_org_invoice_key_idx")).toMatch(
      /\(organization_id, NULLIF\(upper\(.*invoice_number.*WHERE \(\(invoice_number IS NOT NULL\) AND \(merchant_tax_id IS NOT NULL\)\)$/,
    );
    for (const [index, column] of [
      ["ocr_calls_user_id_idx", "user_id"],
      ["jobs_user_id_idx", "user_id"],
      ["invitation_inviter_id_idx", "inviter_id"],
      ["admin_audit_log_actor_id_idx", "actor_id"],
      ["support_messages_org_idx", "organization_id"],
      ["support_messages_receipt_idx", "receipt_id"],
    ]) {
      expect(def(index!)).toMatch(new RegExp(`\\(${column}\\)$`));
    }
    // The workspace quota index leads with organization_id, so it serves the set-null too.
    expect(def("ocr_rounds_org_created_at_idx")).toContain("(organization_id, created_at)");
    expect(def("ocr_rounds_organization_id_idx")).toBe("");
    expect(def("ocr_rounds_allowance_key_created_at_idx")).toMatch(
      /\(allowance_key, created_at\) WHERE \(allowance_key IS NOT NULL\)$/,
    );
    expect(def("receipts_reviewed_by_idx")).toMatch(
      /\(reviewed_by\) WHERE \(reviewed_by IS NOT NULL\)$/,
    );
    expect(def("receipts_last_attempt_at_idx")).toBe("");
    expect(def("member_organization_id_idx")).toBe("");
  });
});

describe.skipIf(!enabled)("0014 drops the step_up_events -> session foreign key", () => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/x");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const probe = `migrations_fk_probe_${process.pid}`;
  const probeUrl = new URL(url);
  probeUrl.pathname = `/${probe}`;
  const db = postgres(probeUrl.toString(), { max: 1, onnotice: () => {} });
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const sessionForeignKeys = () =>
    db`select conname from pg_constraint where contype = 'f'
      and conrelid = 'public.step_up_events'::regclass and confrelid = 'public.session'::regclass`;

  beforeAll(async () => {
    await admin.unsafe(`drop database if exists ${probe} with (force)`);
    await admin.unsafe(`create database ${probe}`);
    for (const file of files.filter((f) => f < "0014")) {
      await db.unsafe(readFileSync(path.join(dir, file), "utf8"));
    }
  });

  afterAll(async () => {
    await db.end();
    await admin.unsafe(`drop database if exists ${probe} with (force)`);
    await admin.end();
  });

  it("finds it by lookup, so a database where it has another name loses it too", async () => {
    // Staging predates the baseline squash; its name may differ from drizzle's.
    await db`alter table step_up_events rename constraint step_up_events_session_id_session_id_fk
      to step_up_events_session_id_fkey`;
    expect(await sessionForeignKeys()).toHaveLength(1);
    await db.unsafe(readFileSync(path.join(dir, "0014_backup_runs.sql"), "utf8"));
    expect(await sessionForeignKeys()).toHaveLength(0);
    const [userFk] = await db`select count(*)::int as n from pg_constraint where contype = 'f'
      and conrelid = 'public.step_up_events'::regclass and confrelid = 'public.user'::regclass`;
    expect(userFk?.n).toBe(1);
  });
});
