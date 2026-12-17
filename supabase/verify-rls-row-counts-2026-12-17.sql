-- Per-table row-count check for the RLS wrap rewrite (schema-rls-wrap-functions-2026-12-17.sql).
-- Store scoping must not change: run this BEFORE and AFTER as each test login and diff the two result sets.
-- Run once per login (owner/admin, GM Maria Chen bd8ea9b8-..., OM Priya Nandy caab02f4-...), in ONE transaction each:
--   begin; set local role authenticated;
--   select set_config('request.jwt.claims', '{"sub":"<uuid>","role":"authenticated"}', true);
--   <the select below>;
--   rollback;
-- Counts go through the real policies. Save the output (e.g. as JSON) and compare per (login, table).
-- BEFORE the rewrite the biggest tables take seconds each as admin (that is the bug); use
--   set local statement_timeout = '60s';
-- and expect the whole run to take a few minutes pre-fix, seconds post-fix. A table that errors is reported as -1.
create or replace function pg_temp.safe_count(t text) returns bigint language plpgsql as $f$
declare n bigint;
begin
  execute format('select count(*) from public.%I', t) into n;
  return n;
exception when others then
  return -1;
end $f$;

select c.relname as table_name, pg_temp.safe_count(c.relname) as visible_rows
  from pg_class c
 where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
 order by 1;
-- Expected: identical visible_rows for every table and every login before vs after. Any difference = stop and roll back
-- the DO block's policies from the saved pg_policies text.
