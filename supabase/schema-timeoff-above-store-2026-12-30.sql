-- Time Off: people who work above a single store (2026-12-30).
--
-- 1. An approver can read the profile of anyone whose approval chain names them personally. Someone above store has no
--    store list, so store overlap alone never matched them and the approver's card had no name to show.
-- 2. Blackout dates do not apply to people above store (owner: "create a rule for them as well to not be affected by
--    blackouts"). Above store is decided from the person's own role here, never from the store written on the request.
--    Their approver still has to approve. Keep the role list in step with ABOVE_STORE_ROLES in src/engine/time-off.js.
--
-- Rollback: drop policy "profiles: time off routed approver read" on public.profiles;
--   drop function public.time_off_my_routed_people(); restore time_off_block_blackout() from
--   schema-timeoff-blackout-block-and-password-2026-12-30.sql; drop function public.time_off_is_above_store(uuid);

create or replace function public.time_off_my_routed_people()
returns uuid[] language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce(array_agg(distinct r.person_id), '{}'::uuid[])
    from public.time_off_approval_routing r
   where r.approver_person_id = auth.uid() and r.person_id is not null;
$$;
revoke all on function public.time_off_my_routed_people() from public, anon;
grant execute on function public.time_off_my_routed_people() to authenticated, service_role;

drop policy if exists "profiles: time off routed approver read" on public.profiles;
create policy "profiles: time off routed approver read" on public.profiles for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and id = any ((select public.time_off_my_routed_people())::uuid[]));

create or replace function public.time_off_is_above_store(p_person uuid)
returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select exists (select 1 from public.profiles p where p.id = p_person and p.role in ('admin', 'owner', 'vp', 'do', 'om',
    'area_supervisor', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support'));
$$;
revoke all on function public.time_off_is_above_store(uuid) from public, anon;
grant execute on function public.time_off_is_above_store(uuid) to authenticated, service_role;

create or replace function public.time_off_block_blackout()
returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
declare why text; asking boolean;
begin
  if not public.time_off_is_client() or NEW.status not in ('pending', 'approved') then return NEW; end if;
  -- Only a new request, an approval, or a change of dates or store. A reopen back to pending is left alone.
  if TG_OP = 'UPDATE'
     and not (NEW.status = 'approved' and OLD.status is distinct from 'approved')
     and NEW.start_date is not distinct from OLD.start_date and NEW.end_date is not distinct from OLD.end_date
     and NEW.loc is not distinct from OLD.loc then
    return NEW;
  end if;
  if public.time_off_is_above_store(NEW.person_id) then return NEW; end if;
  asking := NEW.status = 'pending' and NEW.person_id = auth.uid();
  why := public.time_off_blackout_reason(NEW.loc, NEW.start_date, NEW.end_date, case when asking then null else auth.uid() end);
  if why is not null then
    raise exception 'These dates are blacked out (%). %', why,
      case when asking then 'Time off can''t be requested on them.' else 'You are not one of the people allowed to override it.' end using errcode = '42501';
  end if;
  return NEW;
end; $function$;
