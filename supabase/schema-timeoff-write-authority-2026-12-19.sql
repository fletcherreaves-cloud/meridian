-- Time Off write authority hardening (readiness audit, 2026-12-19).  APPLIED LIVE 2026-12-19, verified 31/31 (see memory/plan-timeoff-write-authority-live-verification-2026-12-19.md).
--
-- WHY: the time-off tables let anyone whose profile covers a store write to that store's requests and
-- balances (the old UPDATE policy on time_off_requests and the old ALL policy on time_off_balances were
-- scoped by store access, not by who may decide), decisions had no compare-and-set, the audit log was
-- written by the client, and the database accepted unbounded / overlapping / cross-store requests.
-- The audit's measurements and the full before/after live in the PR; the migration below is the fix.
--
-- WHAT THIS DOES (all idempotent -- safe to re-run; rollback is supabase/rollback-timeoff-write-authority-2026-12-19.sql):
--   1. time_off_requests UPDATE policy: only the requester, a Time Off admin, or the person's ACTIVE approver
--      (existing is_active_time_off_approver: routing step 1/2, or live temp coverage) can touch a row at all.
--   2. BEFORE trigger time_off_requests_a_authority (named so it fires before the balance-floor trigger):
--        - state machine  pending -> approved|denied|cancelled, approved -> cancelled, denied|cancelled -> pending
--          (admin reopen only); everything else is rejected.  A decision on a row that already moved (the losing
--          racer) fails with SQLSTATE PT409 (PostgREST returns HTTP 409 directly; the serialization-failure codes are auto-retried by PostgREST and must not be used) because the BEFORE trigger sees the committed row.
--        - requester: may cancel own pending/approved, or edit own PENDING bucket/dates/days/note; never loc,
--          paid, current_step, awarded_by, person_id.  Decider: status (+ bucket at approval) only.
--        - validation for non-admins: days <= date range, max span, note length, no overlapping active request
--          for the same person (advisory-locked per person so two concurrent inserts cannot both pass), loc must
--          be '' or one of the person's own stores, paid=false only on the unpaid bucket.
--        - decided_at is stamped by the database on every status change.
--      Service-role / postgres sessions (the escalation job, Management API, the SECURITY DEFINER balance trigger)
--      are not "client" sessions (current_user not anon/authenticated) and pass through untouched.
--   3. time_off_balances: ALL policy split into INSERT/UPDATE/DELETE.  Writers: a Time Off admin, or the person's
--      active approver (never the person themselves), or a vp/do/om balance approver holding an approved
--      balance-change request they decided in the last 10 minutes for that person/bucket/year (that is exactly how
--      the app applies a balance change).  DELETE: Time Off admin.  Store scope (my_locs) is kept as before.
--      BEFORE trigger: used_days is database-maintained (clients cannot set or change it), key columns immutable,
--      sanity bounds on granted/carried/adjusted.
--   4. Server-side audit: AFTER triggers on requests and balances write rows to time_off_audit_log with
--      actor_id = auth.uid() under action names 'db.request.insert' / 'db.request.update' / 'db.balance.change'.
--      Clients can no longer write 'db.*' actions, cannot claim another actor (actor is forced to auth.uid()), and
--      the app's own decision/submit/cancel/award/balance rows are accepted only as annotations of a change the
--      same user really made in the last 10 minutes (the deny comment still lands where the Denied report reads it).
--
-- NO app code change is required: every call the app makes today is still allowed.  An optional hardening
-- (adding .eq('status','pending') to decide updates) is described in the PR.
--
-- Tunables (edit the two constants in time_off_requests_authority() if the owner picks other numbers):
--   max span for a non-admin request: 31 calendar days;  max note: 500 characters.  Admins: 366 days / 2000 chars.

-- ============================================================================
-- helpers
-- ============================================================================

-- True only for a real client session.  Trigger functions below are SECURITY INVOKER, so current_user is the
-- calling role; the SECURITY DEFINER booking trigger (enforce_time_off_balance) runs as the table owner and the
-- service-role job runs as service_role, so both read as "not client".
create or replace function public.time_off_is_client()
returns boolean language sql stable
as $$ select current_user in ('anon', 'authenticated') $$;

-- Stores that belong to a person: their profile's accessible_locs plus any store on one of their balance rows
-- (zero-stripped).  Self or Time Off admin only -- this is exposed over RPC, so it must not leak other people.
create or replace function public.time_off_person_locs(p_person_id uuid)
returns text[]
language sql stable security definer set search_path = public
as $$
  select case
    when p_person_id is distinct from auth.uid() and not public.is_time_off_admin() then '{}'::text[]
    else coalesce((
      select array_agg(distinct x) from (
        select ltrim(l, '0') as x from public.profiles p, unnest(coalesce(p.accessible_locs, '{}'::text[])) as l where p.id = p_person_id
        union
        select ltrim(b.loc, '0') from public.time_off_balances b where b.person_id = p_person_id
      ) t where x <> ''), '{}'::text[])
  end
$$;

-- Does this person already have a pending/approved request overlapping [start,end]?  SECURITY DEFINER so the
-- check sees the person's rows whatever RLS says; self or Time Off admin only (RPC-exposed).
create or replace function public.time_off_person_overlap_exists(p_person_id uuid, p_start date, p_end date, p_exclude_id uuid default null)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when p_person_id is distinct from auth.uid() and not public.is_time_off_admin() then false
    else exists (
      select 1 from public.time_off_requests r
      where r.person_id = p_person_id and r.status in ('pending', 'approved')
        and r.start_date <= p_end and r.end_date >= p_start
        and (p_exclude_id is null or r.id <> p_exclude_id))
  end
$$;

-- Has the caller really changed (db.* audit row) this target in the last 10 minutes?  Caller-only.
create or replace function public.time_off_audit_has_evidence(p_target_id text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.time_off_audit_log a
    where a.actor_id = auth.uid() and a.action like 'db.%' and a.target_id = p_target_id
      and a.created_at >= now() - interval '10 minutes')
$$;

-- Writes one authoritative audit row; actor is the database's own auth.uid() (null for service-role jobs).
create or replace function public.time_off_audit_write(p_action text, p_target_type text, p_target_id text, p_before jsonb, p_after jsonb)
returns void
language sql security definer set search_path = public
as $$
  insert into public.time_off_audit_log (actor_id, action, target_type, target_id, before_data, after_data)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_before, p_after)
$$;
-- these are internal plumbing: nothing should call the writer over RPC
revoke all on function public.time_off_audit_write(text, text, text, jsonb, jsonb) from public, anon, authenticated;

-- ============================================================================
-- time_off_requests: policy + authority/validation trigger
-- ============================================================================

drop policy if exists "time_off_requests: self or overseer update" on public.time_off_requests;
drop policy if exists "time_off_requests: requester or decider update" on public.time_off_requests;
create policy "time_off_requests: requester or decider update" on public.time_off_requests for update
  using (
    person_id = (select auth.uid())
    or (select public.is_time_off_admin())
    or (select public.is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id))
  )
  with check (
    person_id = (select auth.uid())
    or (select public.is_time_off_admin())
    or (select public.is_active_time_off_approver(time_off_requests.loc, time_off_requests.person_id))
  );

create or replace function public.time_off_requests_authority()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  c_max_span_client constant int := 31;     -- calendar days, non-admin
  c_max_span_admin  constant int := 366;
  c_max_note_client constant int := 500;
  c_max_note_admin  constant int := 2000;
  uid          uuid := auth.uid();
  v_admin      boolean;
  v_self       boolean;
  v_decider    boolean := false;
  v_ok         boolean := false;
  v_content    boolean := false;
  v_span       int;
  v_own_locs   text[];
begin
  if not public.time_off_is_client() then
    return NEW;                                   -- service role / owner-run SQL / definer triggers
  end if;
  if uid is null then
    raise exception 'time off: not signed in' using errcode = '42501';
  end if;
  v_admin := public.is_time_off_admin();

  if TG_OP = 'UPDATE' then
    if NEW.person_id is distinct from OLD.person_id then
      raise exception 'time off: a request cannot be moved to another person' using errcode = '42501';
    end if;
    v_self := (OLD.person_id = uid);
    if not v_admin then
      v_decider := public.is_active_time_off_approver(OLD.loc, OLD.person_id);
    end if;

    v_content := NEW.bucket is distinct from OLD.bucket or NEW.start_date is distinct from OLD.start_date
              or NEW.end_date is distinct from OLD.end_date or NEW.days_requested is distinct from OLD.days_requested
              or NEW.note is distinct from OLD.note;

    -- ---- status transitions (the compare-and-set: OLD is the committed row, even for the losing racer) ----
    if NEW.status is distinct from OLD.status then
      if OLD.status = 'pending' and NEW.status in ('approved', 'denied') then
        v_ok := v_admin or (v_decider and not v_self);          -- a non-admin never decides their own request
      elsif OLD.status in ('pending', 'approved') and NEW.status = 'cancelled' then
        v_ok := v_self or v_admin or v_decider;
      elsif OLD.status in ('denied', 'cancelled') and NEW.status = 'pending' then
        v_ok := v_admin;                                         -- reopen
      end if;
      if not v_ok then
        if OLD.status in ('approved', 'denied', 'cancelled') then
          raise exception 'time off: this request was already % and cannot become %', OLD.status, NEW.status using errcode = 'PT409';
        end if;
        raise exception 'time off: you are not allowed to set this request to %', NEW.status using errcode = '42501';
      end if;
      NEW.decided_at := now();
    elsif OLD.status in ('approved', 'denied', 'cancelled') and NEW.decided_at is distinct from OLD.decided_at then
      -- same-status "decision" on an already-decided row (two approvers both approving, double cancel): one winner
      raise exception 'time off: this request was already %', OLD.status using errcode = 'PT409';
    end if;

    -- ---- which columns each party may change ----
    if not v_admin then
      if NEW.loc is distinct from OLD.loc or NEW.paid is distinct from OLD.paid
         or NEW.current_step is distinct from OLD.current_step or NEW.awarded_by is distinct from OLD.awarded_by then
        raise exception 'time off: loc, paid, step and award fields can only be changed by a Time Off admin' using errcode = '42501';
      end if;
      if v_content then
        if v_self and OLD.status = 'pending' and NEW.status = 'pending' then
          null;                                                  -- requester edits own pending request (validated below)
        elsif v_decider and not v_self and OLD.status = 'pending' and NEW.status = 'approved'
              and NEW.start_date = OLD.start_date and NEW.end_date = OLD.end_date
              and NEW.days_requested = OLD.days_requested and NEW.note is not distinct from OLD.note then
          null;                                                  -- approver's vacation-in-lieu bucket switch at approval
        else
          raise exception 'time off: only the requester can edit a pending request''s details' using errcode = '42501';
        end if;
      end if;
    end if;
  else
    -- INSERT.  The self-insert policy already pins person_id/status/awarded_by/current_step.
    if not v_admin then
      if NEW.person_id <> uid then
        raise exception 'time off: you can only submit your own request' using errcode = '42501';
      end if;
      NEW.decided_at := null;
      v_content := true;
    else
      v_content := true;
    end if;
  end if;

  -- ---- validation (inserts, edits, admin changes) ----
  if v_content or TG_OP = 'INSERT' then
    v_span := (NEW.end_date - NEW.start_date) + 1;
    if NEW.days_requested > v_span then
      raise exception 'time off: days requested (%) cannot exceed the date range (% days)', NEW.days_requested, v_span using errcode = '23514';
    end if;
    if v_span > (case when v_admin then c_max_span_admin else c_max_span_client end) then
      raise exception 'time off: a single request can cover at most % days', (case when v_admin then c_max_span_admin else c_max_span_client end) using errcode = '23514';
    end if;
    if char_length(coalesce(NEW.note, '')) > (case when v_admin then c_max_note_admin else c_max_note_client end) then
      raise exception 'time off: note is too long (max % characters)', (case when v_admin then c_max_note_admin else c_max_note_client end) using errcode = '23514';
    end if;
    if not v_admin then
      if NEW.start_date < current_date - 366 or NEW.end_date > current_date + 800 then
        raise exception 'time off: those dates are outside the allowed window' using errcode = '23514';
      end if;
      if NEW.bucket <> 'unpaid' and NEW.paid is distinct from true then
        raise exception 'time off: only the unpaid bucket can be unpaid' using errcode = '23514';
      end if;
    end if;
  end if;

  if TG_OP = 'INSERT' and not v_admin then
    NEW.loc := coalesce(ltrim(NEW.loc, '0'), '');
    if NEW.loc <> '' then
      v_own_locs := public.time_off_person_locs(NEW.person_id);
      if not (NEW.loc = any (v_own_locs)) then
        raise exception 'time off: the store on a request must be your own store' using errcode = '42501';
      end if;
    end if;
  end if;

  -- overlap: only when the dates/bucket/person changed or a row (re)enters an active status; admins are exempt
  -- (they log corrections and partial days).  Per-person advisory lock closes the concurrent-insert gap.
  if not v_admin and NEW.status in ('pending', 'approved')
     and (TG_OP = 'INSERT' or NEW.start_date is distinct from OLD.start_date or NEW.end_date is distinct from OLD.end_date) then
    perform pg_advisory_xact_lock(hashtextextended('time_off_person:' || NEW.person_id::text, 0));
    if public.time_off_person_overlap_exists(NEW.person_id, NEW.start_date, NEW.end_date, NEW.id) then
      raise exception 'time off: you already have a pending or approved request overlapping those dates' using errcode = '23P01';
    end if;
  end if;

  return NEW;
end;
$$;

drop trigger if exists time_off_requests_a_authority on public.time_off_requests;
create trigger time_off_requests_a_authority before insert or update on public.time_off_requests
  for each row execute function public.time_off_requests_authority();

create or replace function public.time_off_requests_audit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  b jsonb; a jsonb;
begin
  a := jsonb_build_object('person_id', NEW.person_id, 'loc', NEW.loc, 'bucket', NEW.bucket, 'status', NEW.status,
        'start_date', NEW.start_date, 'end_date', NEW.end_date, 'days_requested', NEW.days_requested,
        'paid', NEW.paid, 'awarded_by', NEW.awarded_by, 'note', NEW.note);
  if TG_OP = 'INSERT' then
    perform public.time_off_audit_write('db.request.insert', 'time_off_requests', NEW.id::text, null, a);
  else
    b := jsonb_build_object('person_id', OLD.person_id, 'loc', OLD.loc, 'bucket', OLD.bucket, 'status', OLD.status,
        'start_date', OLD.start_date, 'end_date', OLD.end_date, 'days_requested', OLD.days_requested,
        'paid', OLD.paid, 'awarded_by', OLD.awarded_by, 'note', OLD.note);
    if a is distinct from b then
      perform public.time_off_audit_write('db.request.update', 'time_off_requests', NEW.id::text, b, a);
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists time_off_requests_z_audit on public.time_off_requests;
create trigger time_off_requests_z_audit after insert or update on public.time_off_requests
  for each row execute function public.time_off_requests_audit();

-- ============================================================================
-- time_off_balances: policies + guard + audit
-- ============================================================================

drop policy if exists "time_off_balances: overseer write" on public.time_off_balances;
drop policy if exists "time_off_balances: authorized insert" on public.time_off_balances;
drop policy if exists "time_off_balances: authorized update" on public.time_off_balances;
drop policy if exists "time_off_balances: admin delete" on public.time_off_balances;

create policy "time_off_balances: authorized insert" on public.time_off_balances for insert
  with check (
    ((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))))
    and (
      (select public.is_time_off_admin())
      or (person_id <> (select auth.uid())
          and ((select public.is_active_time_off_approver(time_off_balances.loc, time_off_balances.person_id))
               or ((select public.is_time_off_balance_approver())
                   and exists (select 1 from public.time_off_balance_change_requests c
                               where c.target_person_id = time_off_balances.person_id and c.bucket = time_off_balances.bucket
                                 and c.year = time_off_balances.year and c.status = 'approved'
                                 and c.decided_by = (select auth.uid()) and c.decided_at > now() - interval '10 minutes'))))
    )
  );

create policy "time_off_balances: authorized update" on public.time_off_balances for update
  using (
    ((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))))
    and (
      (select public.is_time_off_admin())
      or (person_id <> (select auth.uid())
          and ((select public.is_active_time_off_approver(time_off_balances.loc, time_off_balances.person_id))
               or ((select public.is_time_off_balance_approver())
                   and exists (select 1 from public.time_off_balance_change_requests c
                               where c.target_person_id = time_off_balances.person_id and c.bucket = time_off_balances.bucket
                                 and c.year = time_off_balances.year and c.status = 'approved'
                                 and c.decided_by = (select auth.uid()) and c.decided_at > now() - interval '10 minutes'))))
    )
  )
  with check (
    ((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))))
    and (
      (select public.is_time_off_admin())
      or (person_id <> (select auth.uid())
          and ((select public.is_active_time_off_approver(time_off_balances.loc, time_off_balances.person_id))
               or ((select public.is_time_off_balance_approver())
                   and exists (select 1 from public.time_off_balance_change_requests c
                               where c.target_person_id = time_off_balances.person_id and c.bucket = time_off_balances.bucket
                                 and c.year = time_off_balances.year and c.status = 'approved'
                                 and c.decided_by = (select auth.uid()) and c.decided_at > now() - interval '10 minutes'))))
    )
  );

create policy "time_off_balances: admin delete" on public.time_off_balances for delete
  using (
    (select public.is_time_off_admin())
    and ((select public.my_locs()) is null or ltrim(loc, '0') in (select unnest((select public.my_locs()))))
  );

create or replace function public.time_off_balances_authority()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not public.time_off_is_client() then
    return NEW;                       -- includes the definer trigger that books/returns used_days on approval/cancel
  end if;
  if TG_OP = 'UPDATE' then
    if NEW.person_id is distinct from OLD.person_id or NEW.bucket is distinct from OLD.bucket or NEW.year is distinct from OLD.year then
      raise exception 'time off: a balance row''s person, bucket and year cannot be changed' using errcode = '42501';
    end if;
    if NEW.used_days is distinct from OLD.used_days then
      raise exception 'time off: used_days is maintained by the database from approved requests' using errcode = '42501';
    end if;
  elsif coalesce(NEW.used_days, 0) <> 0 then
    raise exception 'time off: used_days is maintained by the database from approved requests' using errcode = '42501';
  end if;
  if NEW.granted_days < 0 or NEW.granted_days > 366 or NEW.carried_in_days < 0 or NEW.carried_in_days > 366
     or NEW.adjusted_days < -366 or NEW.adjusted_days > 366 then
    raise exception 'time off: balance amounts are outside the allowed range' using errcode = '23514';
  end if;
  NEW.updated_at := now();
  return NEW;
end;
$$;

drop trigger if exists time_off_balances_a_authority on public.time_off_balances;
create trigger time_off_balances_a_authority before insert or update on public.time_off_balances
  for each row execute function public.time_off_balances_authority();

create or replace function public.time_off_balances_audit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  b jsonb; a jsonb;
begin
  a := jsonb_build_object('loc', NEW.loc, 'granted_days', NEW.granted_days, 'carried_in_days', NEW.carried_in_days,
        'used_days', NEW.used_days, 'adjusted_days', NEW.adjusted_days, 'grant_source', NEW.grant_source);
  if TG_OP = 'INSERT' then
    b := null;
  else
    b := jsonb_build_object('loc', OLD.loc, 'granted_days', OLD.granted_days, 'carried_in_days', OLD.carried_in_days,
        'used_days', OLD.used_days, 'adjusted_days', OLD.adjusted_days, 'grant_source', OLD.grant_source);
  end if;
  if b is distinct from a then
    perform public.time_off_audit_write('db.balance.change', 'time_off_balances',
      NEW.person_id::text || ':' || NEW.bucket || ':' || NEW.year::text, b, a);
  end if;
  return NEW;
end;
$$;

drop trigger if exists time_off_balances_z_audit on public.time_off_balances;
create trigger time_off_balances_z_audit after insert or update on public.time_off_balances
  for each row execute function public.time_off_balances_audit();

-- ============================================================================
-- time_off_audit_log: the client can only write rows as itself
-- ============================================================================

drop policy if exists "time_off_audit_log: self insert" on public.time_off_audit_log;
create policy "time_off_audit_log: self insert" on public.time_off_audit_log for insert
  with check (actor_id = (select auth.uid()));

create or replace function public.time_off_audit_log_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not public.time_off_is_client() then
    return NEW;
  end if;
  if NEW.actor_id is not null and NEW.actor_id <> auth.uid() then
    raise exception 'time off audit: the actor must be the signed-in user' using errcode = '42501';
  end if;
  NEW.actor_id := auth.uid();                        -- never trust the client's actor field
  if NEW.action like 'db.%' then
    raise exception 'time off audit: db.* actions are written by the database only' using errcode = '42501';
  end if;
  -- decision-grade rows are annotations of a change this user really made (the deny comment rides on one)
  if NEW.action in ('request.submit', 'request.approve', 'request.approve_bucket_override', 'request.override_approve',
                    'request.deny', 'request.reopen', 'request.cancel', 'request.award', 'balance.adjust', 'balance.auto_grant')
     and not public.time_off_audit_has_evidence(NEW.target_id) then
    raise exception 'time off audit: no matching change by you to record for this action' using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists time_off_audit_log_a_guard on public.time_off_audit_log;
create trigger time_off_audit_log_a_guard before insert on public.time_off_audit_log
  for each row execute function public.time_off_audit_log_guard();
