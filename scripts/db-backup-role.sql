-- The backup runner's login (docs/runbook.md, Backups). Run as `postgres` in each database that is backed up,
-- after replacing REPLACE_WITH_PASSWORD with a fresh random value (openssl rand -hex 32). Safe to run again: it
-- creates the role only if it is missing and then sets the password and grants.
--
-- It reads everything in the two schemas the backup dumps and writes only `backup_runs` (its run records).
-- bypassrls: every app table has row-level security on and no policies, so without it pg_dump (row_security off)
-- stops with an error instead of dumping fewer rows. Supabase's `postgres` role has bypassrls and so can grant it.
-- Default privileges keep tables added by later migrations (run as `postgres`) readable.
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
grant insert, update on public.backup_runs to backup_runner;
alter default privileges for role postgres in schema public, drizzle grant select on tables to backup_runner;
alter default privileges for role postgres in schema public, drizzle grant select on sequences to backup_runner;
