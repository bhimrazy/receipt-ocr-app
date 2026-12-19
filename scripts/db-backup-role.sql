-- The backup runner's login (docs/runbook.md, Backups). Run as `postgres` in each database that is backed up,
-- after replacing REPLACE_WITH_PASSWORD with a fresh random value (openssl rand -hex 32). Safe to run again: it
-- creates the role only if it is missing, then sets the password and the grants. Needs Postgres 17+ (MAINTAIN).
--
-- It reads the two schemas the backup dumps and writes only `backup_runs` (its run records).
-- bypassrls: every app table has row-level security on and no policies, so without it pg_dump (row_security off)
-- stops with an error instead of dumping fewer rows. Supabase's `postgres` role has bypassrls and so can grant it.
--
-- The five tables whose data backups leave out hold live bearer secrets (sessions, verification tokens, step-up
-- codes) and counters. The role gets MAINTAIN on them instead of SELECT: pg_dump still locks them and dumps their
-- definitions, but `select` from them is denied. The trade-off: MAINTAIN also allows VACUUM, ANALYZE, REINDEX,
-- CLUSTER and LOCK TABLE on them, so a leaked runner password could slow those tables (not read or change rows).
do $$
begin
  if not exists (select from pg_roles where rolname = 'backup_runner') then
    create role backup_runner with login bypassrls connection limit 3;
  end if;
end
$$;
alter role backup_runner with login bypassrls connection limit 3 password 'REPLACE_WITH_PASSWORD';
grant usage on schema public, drizzle to backup_runner;
grant select on all tables in schema public, drizzle to backup_runner;
grant select on all sequences in schema public, drizzle to backup_runner;
revoke select on public.session, public.verification, public.rate_limit, public.app_rate_limits,
  public.step_up_codes from backup_runner;
grant maintain on public.session, public.verification, public.rate_limit, public.app_rate_limits,
  public.step_up_codes to backup_runner;
grant insert, update on public.backup_runs to backup_runner;
-- Default privileges apply to objects later created by the named role, so they must name the role that runs
-- migrations (`postgres` on Supabase and in compose); a table it adds is then readable without rerunning this.
-- A new table whose data backups leave out needs its own revoke and grant here.
alter default privileges for role postgres in schema public, drizzle grant select on tables to backup_runner;
alter default privileges for role postgres in schema public, drizzle grant select on sequences to backup_runner;
