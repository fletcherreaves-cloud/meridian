-- Who may approve or deny a time off request (owner, 2026-12-22: "anyone with admin, or rights over the individual
-- requesting time off should also be able to grant it as well").
--   Already true: Time Off admins, and anyone on the person's approval chain at any step.
--   Added here: a leader over the store who is not on the chain. All three must hold:
--     1. the request's store is one of the leader's stores (my_locs(), so a disabled account has none);
--     2. the leader is GM, Area Supervisor, OM, DO or VP;
--     3. the leader outranks the requester. Store access alone is not authority: 215 invited shift managers have it, and
--        without this they could approve each other or their GM.
--   Office, support and other roles as requesters: chain or admin only (rank is null, so rule 3 never holds).
-- Decisions on requests only. Balance editing keeps its own, narrower rule (is_active_time_off_approver), and who gets
-- notified is still the chain. Self-approval stays blocked. Safe to run twice.
-- ROLLBACK: re-run the time_off_requests_authority definition and the "requester or decider update" policy from
--   schema-timeoff-write-authority-2026-12-19.sql (both use is_active_time_off_approver).
begin;
create or replace function public.time_off_role_rank(p_role text)
returns int language sql immutable set search_path = public as $$
  select case p_role when 'admin' then 1 when 'owner' then 1 when 'vp' then 2 when 'do' then 3 when 'om' then 4
    when 'area_supervisor' then 5 when 'gm' then 6 when 'sm_am_dm' then 7 when 'manager' then 7 end;
$$;

create or replace function public.oversees_time_off_requester(p_loc text, p_person_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_person_id <> auth.uid()
    and ltrim(coalesce(p_loc, ''), '0') <> ''
    and ltrim(p_loc, '0') = any (public.my_locs())
    and exists (
      select 1 from public.profiles me, public.profiles them
      where me.id = auth.uid() and them.id = p_person_id
        and public.time_off_role_rank(me.role) <= 6
        and public.time_off_role_rank(me.role) < public.time_off_role_rank(them.role)), false);
$$;
comment on function public.oversees_time_off_requester(text, uuid) is
  'TRUE if auth.uid() is a GM-or-above over the request''s store who outranks the requester (owner, 2026-12-22).';

create or replace function public.can_decide_time_off(p_loc text, p_person_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_time_off_approver(p_loc, p_person_id) or public.oversees_time_off_requester(p_loc, p_person_id);
$$;
comment on function public.can_decide_time_off(text, uuid) is
  'Who may approve or deny a request besides Time Off admins: the approval chain, or a leader over the store who outranks the requester.';

revoke all on function public.oversees_time_off_requester(text, uuid), public.can_decide_time_off(text, uuid) from public, anon;
grant execute on function public.oversees_time_off_requester(text, uuid), public.can_decide_time_off(text, uuid) to authenticated, service_role;

drop policy if exists "time_off_requests: requester or decider update" on public.time_off_requests;
create policy "time_off_requests: requester or decider update" on public.time_off_requests for update
  using (person_id = (select auth.uid()) or (select public.is_time_off_admin()) or (select public.can_decide_time_off(time_off_requests.loc, time_off_requests.person_id)))
  with check (person_id = (select auth.uid()) or (select public.is_time_off_admin()) or (select public.can_decide_time_off(time_off_requests.loc, time_off_requests.person_id)));

-- Same trigger as live, one line changed (v_decider).
CREATE OR REPLACE FUNCTION public.time_off_requests_authority()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
      v_decider := public.can_decide_time_off(OLD.loc, OLD.person_id);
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
$function$;
commit;
