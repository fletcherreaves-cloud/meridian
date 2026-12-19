-- ROLLBACK for schema-timeoff-write-authority-2026-12-19.sql.  Restores the policies exactly as read from the
-- live database through the Management API on 2026-12-19 (pg_policies), and removes everything the migration
-- added.  Idempotent.  Rows written to time_off_audit_log by the new triggers (action 'db.*') are kept: they are
-- history, and the old policy/trigger set ignores them.
--
-- Run order matters only in that the triggers go before the functions they use.

-- triggers added by the migration
drop trigger if exists time_off_requests_a_authority on public.time_off_requests;
drop trigger if exists time_off_requests_z_audit on public.time_off_requests;
drop trigger if exists time_off_balances_a_authority on public.time_off_balances;
drop trigger if exists time_off_balances_z_audit on public.time_off_balances;
drop trigger if exists time_off_audit_log_a_guard on public.time_off_audit_log;

-- policies added by the migration
drop policy if exists "time_off_requests: requester or decider update" on public.time_off_requests;
drop policy if exists "time_off_balances: authorized insert" on public.time_off_balances;
drop policy if exists "time_off_balances: authorized update" on public.time_off_balances;
drop policy if exists "time_off_balances: admin delete" on public.time_off_balances;

-- policies as they were live (verbatim from pg_policies, 2026-12-19)
drop policy if exists "time_off_requests: self or overseer update" on public.time_off_requests;
create policy "time_off_requests: self or overseer update" on public.time_off_requests for update
  using (
    (person_id = (select auth.uid()))
    or ((select public.my_locs()) is null)
    or (ltrim(loc, '0') in (select unnest((select public.my_locs()))))
    or (select public.is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id))
  );

drop policy if exists "time_off_balances: overseer write" on public.time_off_balances;
create policy "time_off_balances: overseer write" on public.time_off_balances for all
  using ( ((select public.my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select public.my_locs())))) )
  with check ( ((select public.my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select public.my_locs())))) );

drop policy if exists "time_off_audit_log: self insert" on public.time_off_audit_log;
create policy "time_off_audit_log: self insert" on public.time_off_audit_log for insert
  with check ( (actor_id = (select auth.uid())) or (actor_id is null) );

-- functions added by the migration (nothing else references them once the triggers/policies above are gone)
drop function if exists public.time_off_requests_authority();
drop function if exists public.time_off_requests_audit();
drop function if exists public.time_off_balances_authority();
drop function if exists public.time_off_balances_audit();
drop function if exists public.time_off_audit_log_guard();
drop function if exists public.time_off_audit_write(text, text, text, jsonb, jsonb);
drop function if exists public.time_off_audit_has_evidence(text);
drop function if exists public.time_off_person_overlap_exists(uuid, date, date, uuid);
drop function if exists public.time_off_person_locs(uuid);
drop function if exists public.time_off_is_client();
