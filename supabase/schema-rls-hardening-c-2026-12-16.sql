-- 2026-12-16 data-access hardening, part C (owner list items 5 and 6). Applied live 2026-12-16.
-- 24 advisor-flagged functions get a fixed search_path. pgcrypto lives in the "extensions" schema, so the two PIN functions keep it on the path.
alter function public.handle_new_user() set search_path = public, pg_temp;
alter function public.get_my_role() set search_path = public, pg_temp;
alter function public.current_tenant_id() set search_path = public, pg_temp;
alter function public.set_tenant_id() set search_path = public, pg_temp;
alter function public.my_locs_test() set search_path = public, pg_temp;
alter function public.role_level(text) set search_path = public, pg_temp;
alter function public.review_role_to_ladder(text) set search_path = public, pg_temp;
alter function public.sage_prompts_guard() set search_path = public, pg_temp;
alter function public.qsr_menu_item_activity_summary(date, date) set search_path = public, pg_temp;
alter function public.set_notification_consent(text) set search_path = public, pg_temp;
alter function public._security_flagged_events_guard_evidence() set search_path = public, pg_temp;
alter function public.log_time_off_account_status() set search_path = public, pg_temp;
alter function public.log_time_off_exception_dismissal() set search_path = public, pg_temp;
alter function public.guard_time_off_request_update() set search_path = public, pg_temp;
alter function public.is_time_off_balance_approver(uuid) set search_path = public, pg_temp;
alter function public.guard_time_off_balance_change_decision() set search_path = public, pg_temp;
alter function public.has_timeoff_pin() set search_path = public, pg_temp;
alter function public.set_timeoff_pin(text) set search_path = public, extensions, pg_temp;
alter function public.verify_timeoff_pin(text) set search_path = public, extensions, pg_temp;
alter function public.admin_force_relogin(uuid) set search_path = public, pg_temp;
alter function public.clear_force_relogin() set search_path = public, pg_temp;
alter function public.enforce_holiday_adjacency() set search_path = public, pg_temp;
alter function public.is_my_developer() set search_path = public, pg_temp;
alter function public.guard_time_off_announcement_ack() set search_path = public, pg_temp;

-- my_locs(): NULL/empty accessible_locs used to mean "every store" for ANY role. Now only admin and owner get that.
create or replace function public.my_locs()
 returns text[]
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
           when p.merged_into is not null or p.disabled_at is not null then '{}'::text[]
           when p.accessible_locs is null or cardinality(p.accessible_locs) = 0
                then (case when p.role in ('admin','owner') then null else '{}'::text[] end)
           else (select array_agg(ltrim(x, '0')) from unnest(p.accessible_locs) as t(x))
         end
  from public.profiles p
  where p.id = auth.uid()
$function$;
-- Auth settings changed the same day through the Management API (not SQL): password_hibp_enabled=true, mailer_otp_exp=3000 (was 604800).
