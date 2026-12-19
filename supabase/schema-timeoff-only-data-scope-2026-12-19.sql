-- ✅ APPLIED LIVE 2026-12-19 (owner go in the Mise chat). Verified with real sign-ins: see memory/finding-timeoff-only-data-scope-2026-12-19.md, "Live results".  (S9)
--
-- RULING (owner, via The Pass): "Time Off-only users only read what's gated to them in Time Off."
-- This adds the database half of that boundary (the app already enforces it in the UI).
--
-- HOW: a person is Time Off-only when a user-scoped panel_access_overrides row with panel_id '__timeoff_only__' and mode 'deny' exists for them
-- (the same sentinel the app's canSeePanel honours, v6.257; admin/owner are never restricted, same as in the app).
--   * public.is_timeoff_only_user()  -- SECURITY DEFINER helper, true only for such a person.
--   * One RESTRICTIVE SELECT policy per operational table: using (not (select public.is_timeoff_only_user())).  Restrictive policies AND with every
--     existing permissive policy, so nothing is widened and no existing policy is edited or dropped.  Anyone who is not Time Off-only evaluates
--     to the same rows as today (the extra term is a constant true).
--   * Tables Time Off needs get NO policy (listed below).  Four need a narrower rule, written out per table:
--       app_notifications  -- Time Off notifications and rows addressed to the person only (the bell must not show data-health/ops alerts)
--       org_config         -- only the keys the Time Off shell reads (org_roles, org_roles_preset_snapshot, globally_disabled_panels)
--       roster/contact/pay-period/geid-link/status-change/pending-invite tables (already role-gated) -- Time Off admins only
--   * storage.objects: restrictive SELECT for authenticated, same helper.
--   Writes are NOT changed here (the ruling is about reads); operational INSERT/UPDATE/DELETE is already role-gated.
--
-- UNCHANGED ON PURPOSE: the service role, every time_off_* object (so this file and Briggs's
-- schema-timeoff-write-authority-2026-12-19.sql touch disjoint objects and can be applied in either order), service role, views (all are
-- security_invoker, so they inherit the base-table policy).
--
-- NOT COVERED (listed in the PR): SECURITY DEFINER RPCs that return data (reveal_employee_identity*, get_or_create_employee_token, ...) carry their
-- own role checks and are out of scope here.
--
-- Idempotent; rollback: supabase/rollback-timeoff-only-data-scope-2026-12-19.sql.
-- Apply in one transaction; verify afterwards as a real Time Off-only JWT (anon key + that user's token, never service role).

begin;

create or replace function public.is_timeoff_only_user()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
           select 1 from public.panel_access_overrides o
           where o.scope_type = 'user' and o.scope_id = (select auth.uid())::text
             and o.panel_id = '__timeoff_only__' and o.mode = 'deny')
     and coalesce((select p.role from public.profiles p where p.id = (select auth.uid())), '') not in ('admin', 'owner')
$$;
revoke all on function public.is_timeoff_only_user() from public, anon;
grant execute on function public.is_timeoff_only_user() to authenticated, service_role;
comment on function public.is_timeoff_only_user() is 'True for a person carrying the __timeoff_only__ sentinel override (admin/owner never). Used by the restrictive timeoff_only policies.';

-- ----------------------------------------------------------------------------------------------------------------------------
-- Tables with a narrower rule
-- ----------------------------------------------------------------------------------------------------------------------------
drop policy if exists "app_notifications: timeoff_only scope" on public.app_notifications;
create policy "app_notifications: timeoff_only scope" on public.app_notifications as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user())
         or starts_with(type, 'time_off')
         or target_user_ids @> array[(select auth.uid())]);

drop policy if exists "org_config: timeoff_only scope" on public.org_config;
create policy "org_config: timeoff_only scope" on public.org_config as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user())
         or key in ('org_roles', 'org_roles_preset_snapshot', 'globally_disabled_panels'));

-- Role-gated people tables the Time Off admin tools read: a Time Off-only person who is not a Time Off admin reads none of it.
drop policy if exists "lifelenz_employee_contact: timeoff_only admin only" on public.lifelenz_employee_contact;
create policy "lifelenz_employee_contact: timeoff_only admin only" on public.lifelenz_employee_contact as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "lifelenz_employee_roster: timeoff_only admin only" on public.lifelenz_employee_roster;
create policy "lifelenz_employee_roster: timeoff_only admin only" on public.lifelenz_employee_roster as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "lifelenz_roster_status_changes: timeoff_only admin only" on public.lifelenz_roster_status_changes;
create policy "lifelenz_roster_status_changes: timeoff_only admin only" on public.lifelenz_roster_status_changes as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "pending_invites: timeoff_only admin only" on public.pending_invites;
create policy "pending_invites: timeoff_only admin only" on public.pending_invites as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "qsr_employee_pay_period_history: timeoff_only admin only" on public.qsr_employee_pay_period_history;
create policy "qsr_employee_pay_period_history: timeoff_only admin only" on public.qsr_employee_pay_period_history as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));
drop policy if exists "qsr_geid_link: timeoff_only admin only" on public.qsr_geid_link;
create policy "qsr_geid_link: timeoff_only admin only" on public.qsr_geid_link as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()) or (select public.is_time_off_admin()));

-- Operational tables: a Time Off-only person reads nothing (181 tables).
drop policy if exists "audit_rows: timeoff_only no read" on public.audit_rows;
create policy "audit_rows: timeoff_only no read" on public.audit_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "cash_sheet_daily: timeoff_only no read" on public.cash_sheet_daily;
create policy "cash_sheet_daily: timeoff_only no read" on public.cash_sheet_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "claude_data_health: timeoff_only no read" on public.claude_data_health;
create policy "claude_data_health: timeoff_only no read" on public.claude_data_health as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "coaching_cycle_notes: timeoff_only no read" on public.coaching_cycle_notes;
create policy "coaching_cycle_notes: timeoff_only no read" on public.coaching_cycle_notes as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "coaching_cycles: timeoff_only no read" on public.coaching_cycles;
create policy "coaching_cycles: timeoff_only no read" on public.coaching_cycles as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "conversion_efficiency: timeoff_only no read" on public.conversion_efficiency;
create policy "conversion_efficiency: timeoff_only no read" on public.conversion_efficiency as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "ctrl_rows: timeoff_only no read" on public.ctrl_rows;
create policy "ctrl_rows: timeoff_only no read" on public.ctrl_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "custom_metric_targets: timeoff_only no read" on public.custom_metric_targets;
create policy "custom_metric_targets: timeoff_only no read" on public.custom_metric_targets as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "custom_reports: timeoff_only no read" on public.custom_reports;
create policy "custom_reports: timeoff_only no read" on public.custom_reports as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "custom_signals: timeoff_only no read" on public.custom_signals;
create policy "custom_signals: timeoff_only no read" on public.custom_signals as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "customer_complaints: timeoff_only no read" on public.customer_complaints;
create policy "customer_complaints: timeoff_only no read" on public.customer_complaints as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "daily_glimpse_daily: timeoff_only no read" on public.daily_glimpse_daily;
create policy "daily_glimpse_daily: timeoff_only no read" on public.daily_glimpse_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "dar_rows: timeoff_only no read" on public.dar_rows;
create policy "dar_rows: timeoff_only no read" on public.dar_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "data_completeness_incidents: timeoff_only no read" on public.data_completeness_incidents;
create policy "data_completeness_incidents: timeoff_only no read" on public.data_completeness_incidents as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "daypart_tpph_targets: timeoff_only no read" on public.daypart_tpph_targets;
create policy "daypart_tpph_targets: timeoff_only no read" on public.daypart_tpph_targets as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "digital_app_monthly: timeoff_only no read" on public.digital_app_monthly;
create policy "digital_app_monthly: timeoff_only no read" on public.digital_app_monthly as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "doordash_payout_summary: timeoff_only no read" on public.doordash_payout_summary;
create policy "doordash_payout_summary: timeoff_only no read" on public.doordash_payout_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "doordash_transactions: timeoff_only no read" on public.doordash_transactions;
create policy "doordash_transactions: timeoff_only no read" on public.doordash_transactions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "email_digest_subscriptions: timeoff_only no read" on public.email_digest_subscriptions;
create policy "email_digest_subscriptions: timeoff_only no read" on public.email_digest_subscriptions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "employee_identity_vault: timeoff_only no read" on public.employee_identity_vault;
create policy "employee_identity_vault: timeoff_only no read" on public.employee_identity_vault as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "employee_pay_rate_changes: timeoff_only no read" on public.employee_pay_rate_changes;
create policy "employee_pay_rate_changes: timeoff_only no read" on public.employee_pay_rate_changes as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "employee_skills: timeoff_only no read" on public.employee_skills;
create policy "employee_skills: timeoff_only no read" on public.employee_skills as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_count_exceptions: timeoff_only no read" on public.eom_count_exceptions;
create policy "eom_count_exceptions: timeoff_only no read" on public.eom_count_exceptions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_count_notifications: timeoff_only no read" on public.eom_count_notifications;
create policy "eom_count_notifications: timeoff_only no read" on public.eom_count_notifications as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_count_progress_log: timeoff_only no read" on public.eom_count_progress_log;
create policy "eom_count_progress_log: timeoff_only no read" on public.eom_count_progress_log as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_count_status: timeoff_only no read" on public.eom_count_status;
create policy "eom_count_status: timeoff_only no read" on public.eom_count_status as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_count_status_history: timeoff_only no read" on public.eom_count_status_history;
create policy "eom_count_status_history: timeoff_only no read" on public.eom_count_status_history as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_integrity_flags: timeoff_only no read" on public.eom_integrity_flags;
create policy "eom_integrity_flags: timeoff_only no read" on public.eom_integrity_flags as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_item_disposition: timeoff_only no read" on public.eom_item_disposition;
create policy "eom_item_disposition: timeoff_only no read" on public.eom_item_disposition as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_notification_settings: timeoff_only no read" on public.eom_notification_settings;
create policy "eom_notification_settings: timeoff_only no read" on public.eom_notification_settings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_secondary_review: timeoff_only no read" on public.eom_secondary_review;
create policy "eom_secondary_review: timeoff_only no read" on public.eom_secondary_review as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_share_links: timeoff_only no read" on public.eom_share_links;
create policy "eom_share_links: timeoff_only no read" on public.eom_share_links as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "eom_snapshots: timeoff_only no read" on public.eom_snapshots;
create policy "eom_snapshots: timeoff_only no read" on public.eom_snapshots as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "equipment_catalog: timeoff_only no read" on public.equipment_catalog;
create policy "equipment_catalog: timeoff_only no read" on public.equipment_catalog as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "equipment_catalog_consumables: timeoff_only no read" on public.equipment_catalog_consumables;
create policy "equipment_catalog_consumables: timeoff_only no read" on public.equipment_catalog_consumables as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "equipment_catalog_settings: timeoff_only no read" on public.equipment_catalog_settings;
create policy "equipment_catalog_settings: timeoff_only no read" on public.equipment_catalog_settings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "equipment_survey_entries: timeoff_only no read" on public.equipment_survey_entries;
create policy "equipment_survey_entries: timeoff_only no read" on public.equipment_survey_entries as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "equipment_survey_links: timeoff_only no read" on public.equipment_survey_links;
create policy "equipment_survey_links: timeoff_only no read" on public.equipment_survey_links as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "event_impact: timeoff_only no read" on public.event_impact;
create policy "event_impact: timeoff_only no read" on public.event_impact as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "fob_rows: timeoff_only no read" on public.fob_rows;
create policy "fob_rows: timeoff_only no read" on public.fob_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "forecast_commit_history: timeoff_only no read" on public.forecast_commit_history;
create policy "forecast_commit_history: timeoff_only no read" on public.forecast_commit_history as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "forecast_commits: timeoff_only no read" on public.forecast_commits;
create policy "forecast_commits: timeoff_only no read" on public.forecast_commits as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "forecast_rolling_captures: timeoff_only no read" on public.forecast_rolling_captures;
create policy "forecast_rolling_captures: timeoff_only no read" on public.forecast_rolling_captures as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "forecast_snapshots: timeoff_only no read" on public.forecast_snapshots;
create policy "forecast_snapshots: timeoff_only no read" on public.forecast_snapshots as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "forecast_week_cache: timeoff_only no read" on public.forecast_week_cache;
create policy "forecast_week_cache: timeoff_only no read" on public.forecast_week_cache as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "gm_monthly_recaps: timeoff_only no read" on public.gm_monthly_recaps;
create policy "gm_monthly_recaps: timeoff_only no read" on public.gm_monthly_recaps as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "graded_visits: timeoff_only no read" on public.graded_visits;
create policy "graded_visits: timeoff_only no read" on public.graded_visits as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "hme_dt_daily: timeoff_only no read" on public.hme_dt_daily;
create policy "hme_dt_daily: timeoff_only no read" on public.hme_dt_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "hourly_projection_accuracy: timeoff_only no read" on public.hourly_projection_accuracy;
create policy "hourly_projection_accuracy: timeoff_only no read" on public.hourly_projection_accuracy as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "identity_reveal_log: timeoff_only no read" on public.identity_reveal_log;
create policy "identity_reveal_log: timeoff_only no read" on public.identity_reveal_log as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "inv_count_sessions: timeoff_only no read" on public.inv_count_sessions;
create policy "inv_count_sessions: timeoff_only no read" on public.inv_count_sessions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "labor_analysis_daily: timeoff_only no read" on public.labor_analysis_daily;
create policy "labor_analysis_daily: timeoff_only no read" on public.labor_analysis_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "labor_exceptions_daily: timeoff_only no read" on public.labor_exceptions_daily;
create policy "labor_exceptions_daily: timeoff_only no read" on public.labor_exceptions_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "labor_exceptions_detail_daily: timeoff_only no read" on public.labor_exceptions_detail_daily;
create policy "labor_exceptions_detail_daily: timeoff_only no read" on public.labor_exceptions_detail_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "labor_rows: timeoff_only no read" on public.labor_rows;
create policy "labor_rows: timeoff_only no read" on public.labor_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_attendance_summary: timeoff_only no read" on public.lifelenz_attendance_summary;
create policy "lifelenz_attendance_summary: timeoff_only no read" on public.lifelenz_attendance_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_compliance_audit: timeoff_only no read" on public.lifelenz_compliance_audit;
create policy "lifelenz_compliance_audit: timeoff_only no read" on public.lifelenz_compliance_audit as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_dar: timeoff_only no read" on public.lifelenz_dar;
create policy "lifelenz_dar: timeoff_only no read" on public.lifelenz_dar as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_employee_performance: timeoff_only no read" on public.lifelenz_employee_performance;
create policy "lifelenz_employee_performance: timeoff_only no read" on public.lifelenz_employee_performance as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_forecast_captures: timeoff_only no read" on public.lifelenz_forecast_captures;
create policy "lifelenz_forecast_captures: timeoff_only no read" on public.lifelenz_forecast_captures as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_job_hours: timeoff_only no read" on public.lifelenz_job_hours;
create policy "lifelenz_job_hours: timeoff_only no read" on public.lifelenz_job_hours as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_job_titles: timeoff_only no read" on public.lifelenz_job_titles;
create policy "lifelenz_job_titles: timeoff_only no read" on public.lifelenz_job_titles as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_labor_week: timeoff_only no read" on public.lifelenz_labor_week;
create policy "lifelenz_labor_week: timeoff_only no read" on public.lifelenz_labor_week as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_payroll_readiness: timeoff_only no read" on public.lifelenz_payroll_readiness;
create policy "lifelenz_payroll_readiness: timeoff_only no read" on public.lifelenz_payroll_readiness as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_punch_edits: timeoff_only no read" on public.lifelenz_punch_edits;
create policy "lifelenz_punch_edits: timeoff_only no read" on public.lifelenz_punch_edits as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_schedule: timeoff_only no read" on public.lifelenz_schedule;
create policy "lifelenz_schedule: timeoff_only no read" on public.lifelenz_schedule as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_schedule_variance: timeoff_only no read" on public.lifelenz_schedule_variance;
create policy "lifelenz_schedule_variance: timeoff_only no read" on public.lifelenz_schedule_variance as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_shift_assignments: timeoff_only no read" on public.lifelenz_shift_assignments;
create policy "lifelenz_shift_assignments: timeoff_only no read" on public.lifelenz_shift_assignments as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "lifelenz_shift_pay: timeoff_only no read" on public.lifelenz_shift_pay;
create policy "lifelenz_shift_pay: timeoff_only no read" on public.lifelenz_shift_pay as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "mcdelivery_monthly: timeoff_only no read" on public.mcdelivery_monthly;
create policy "mcdelivery_monthly: timeoff_only no read" on public.mcdelivery_monthly as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "monthly_targets: timeoff_only no read" on public.monthly_targets;
create policy "monthly_targets: timeoff_only no read" on public.monthly_targets as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "new_store_launch_plan: timeoff_only no read" on public.new_store_launch_plan;
create policy "new_store_launch_plan: timeoff_only no read" on public.new_store_launch_plan as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "news_mentions: timeoff_only no read" on public.news_mentions;
create policy "news_mentions: timeoff_only no read" on public.news_mentions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "oil_efficiency: timeoff_only no read" on public.oil_efficiency;
create policy "oil_efficiency: timeoff_only no read" on public.oil_efficiency as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "one_pager_action_items: timeoff_only no read" on public.one_pager_action_items;
create policy "one_pager_action_items: timeoff_only no read" on public.one_pager_action_items as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "one_pagers: timeoff_only no read" on public.one_pagers;
create policy "one_pagers: timeoff_only no read" on public.one_pagers as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "ops_rows: timeoff_only no read" on public.ops_rows;
create policy "ops_rows: timeoff_only no read" on public.ops_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "ops_sales_daily: timeoff_only no read" on public.ops_sales_daily;
create policy "ops_sales_daily: timeoff_only no read" on public.ops_sales_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "org_assignment_audit: timeoff_only no read" on public.org_assignment_audit;
create policy "org_assignment_audit: timeoff_only no read" on public.org_assignment_audit as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "org_contact_directory: timeoff_only no read" on public.org_contact_directory;
create policy "org_contact_directory: timeoff_only no read" on public.org_contact_directory as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "org_event_exceptions: timeoff_only no read" on public.org_event_exceptions;
create policy "org_event_exceptions: timeoff_only no read" on public.org_event_exceptions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "org_events: timeoff_only no read" on public.org_events;
create policy "org_events: timeoff_only no read" on public.org_events as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "org_school_config: timeoff_only no read" on public.org_school_config;
create policy "org_school_config: timeoff_only no read" on public.org_school_config as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "panel_owner_grants: timeoff_only no read" on public.panel_owner_grants;
create policy "panel_owner_grants: timeoff_only no read" on public.panel_owner_grants as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "pay_events: timeoff_only no read" on public.pay_events;
create policy "pay_events: timeoff_only no read" on public.pay_events as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "peaks_rows: timeoff_only no read" on public.peaks_rows;
create policy "peaks_rows: timeoff_only no read" on public.peaks_rows as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "pending_reports: timeoff_only no read" on public.pending_reports;
create policy "pending_reports: timeoff_only no read" on public.pending_reports as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "profile_merges: timeoff_only no read" on public.profile_merges;
create policy "profile_merges: timeoff_only no read" on public.profile_merges as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "pull_schedule_config: timeoff_only no read" on public.pull_schedule_config;
create policy "pull_schedule_config: timeoff_only no read" on public.pull_schedule_config as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_cash_sheet: timeoff_only no read" on public.qsr_cash_sheet;
create policy "qsr_cash_sheet: timeoff_only no read" on public.qsr_cash_sheet as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_checklist_submissions: timeoff_only no read" on public.qsr_checklist_submissions;
create policy "qsr_checklist_submissions: timeoff_only no read" on public.qsr_checklist_submissions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_daily_activity: timeoff_only no read" on public.qsr_daily_activity;
create policy "qsr_daily_activity: timeoff_only no read" on public.qsr_daily_activity as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_daily_activity_rollup: timeoff_only no read" on public.qsr_daily_activity_rollup;
create policy "qsr_daily_activity_rollup: timeoff_only no read" on public.qsr_daily_activity_rollup as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_dar_manual: timeoff_only no read" on public.qsr_dar_manual;
create policy "qsr_dar_manual: timeoff_only no read" on public.qsr_dar_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_delivery_transactions_daily: timeoff_only no read" on public.qsr_delivery_transactions_daily;
create policy "qsr_delivery_transactions_daily: timeoff_only no read" on public.qsr_delivery_transactions_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_ebos_daily: timeoff_only no read" on public.qsr_ebos_daily;
create policy "qsr_ebos_daily: timeoff_only no read" on public.qsr_ebos_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_ebos_line_items: timeoff_only no read" on public.qsr_ebos_line_items;
create policy "qsr_ebos_line_items: timeoff_only no read" on public.qsr_ebos_line_items as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_employee_tenure: timeoff_only no read" on public.qsr_employee_tenure;
create policy "qsr_employee_tenure: timeoff_only no read" on public.qsr_employee_tenure as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_field_definitions: timeoff_only no read" on public.qsr_field_definitions;
create policy "qsr_field_definitions: timeoff_only no read" on public.qsr_field_definitions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_fob: timeoff_only no read" on public.qsr_fob;
create policy "qsr_fob: timeoff_only no read" on public.qsr_fob as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_forms_completion: timeoff_only no read" on public.qsr_forms_completion;
create policy "qsr_forms_completion: timeoff_only no read" on public.qsr_forms_completion as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_forms_reviews: timeoff_only no read" on public.qsr_forms_reviews;
create policy "qsr_forms_reviews: timeoff_only no read" on public.qsr_forms_reviews as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_inventory_summary: timeoff_only no read" on public.qsr_inventory_summary;
create policy "qsr_inventory_summary: timeoff_only no read" on public.qsr_inventory_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_labor_summary: timeoff_only no read" on public.qsr_labor_summary;
create policy "qsr_labor_summary: timeoff_only no read" on public.qsr_labor_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_mcp_service_time_stats: timeoff_only no read" on public.qsr_mcp_service_time_stats;
create policy "qsr_mcp_service_time_stats: timeoff_only no read" on public.qsr_mcp_service_time_stats as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_mcp_time_slice_summary: timeoff_only no read" on public.qsr_mcp_time_slice_summary;
create policy "qsr_mcp_time_slice_summary: timeoff_only no read" on public.qsr_mcp_time_slice_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_mcp_token_cache: timeoff_only no read" on public.qsr_mcp_token_cache;
create policy "qsr_mcp_token_cache: timeoff_only no read" on public.qsr_mcp_token_cache as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_menu_item_activity: timeoff_only no read" on public.qsr_menu_item_activity;
create policy "qsr_menu_item_activity: timeoff_only no read" on public.qsr_menu_item_activity as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_menu_item_recipe: timeoff_only no read" on public.qsr_menu_item_recipe;
create policy "qsr_menu_item_recipe: timeoff_only no read" on public.qsr_menu_item_recipe as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_menu_items: timeoff_only no read" on public.qsr_menu_items;
create policy "qsr_menu_items: timeoff_only no read" on public.qsr_menu_items as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_menu_price_comparison: timeoff_only no read" on public.qsr_menu_price_comparison;
create policy "qsr_menu_price_comparison: timeoff_only no read" on public.qsr_menu_price_comparison as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_onhand: timeoff_only no read" on public.qsr_onhand;
create policy "qsr_onhand: timeoff_only no read" on public.qsr_onhand as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_onhand_item_history: timeoff_only no read" on public.qsr_onhand_item_history;
create policy "qsr_onhand_item_history: timeoff_only no read" on public.qsr_onhand_item_history as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_peaks_sales: timeoff_only no read" on public.qsr_peaks_sales;
create policy "qsr_peaks_sales: timeoff_only no read" on public.qsr_peaks_sales as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_pmix_manual: timeoff_only no read" on public.qsr_pmix_manual;
create policy "qsr_pmix_manual: timeoff_only no read" on public.qsr_pmix_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_product_mix: timeoff_only no read" on public.qsr_product_mix;
create policy "qsr_product_mix: timeoff_only no read" on public.qsr_product_mix as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_product_outage: timeoff_only no read" on public.qsr_product_outage;
create policy "qsr_product_outage: timeoff_only no read" on public.qsr_product_outage as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_punch_times: timeoff_only no read" on public.qsr_punch_times;
create policy "qsr_punch_times: timeoff_only no read" on public.qsr_punch_times as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_raw_item_detail: timeoff_only no read" on public.qsr_raw_item_detail;
create policy "qsr_raw_item_detail: timeoff_only no read" on public.qsr_raw_item_detail as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_raw_item_detail_manual: timeoff_only no read" on public.qsr_raw_item_detail_manual;
create policy "qsr_raw_item_detail_manual: timeoff_only no read" on public.qsr_raw_item_detail_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_raw_item_info: timeoff_only no read" on public.qsr_raw_item_info;
create policy "qsr_raw_item_info: timeoff_only no read" on public.qsr_raw_item_info as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_sales_mix: timeoff_only no read" on public.qsr_sales_mix;
create policy "qsr_sales_mix: timeoff_only no read" on public.qsr_sales_mix as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_sales_quarter_hour: timeoff_only no read" on public.qsr_sales_quarter_hour;
create policy "qsr_sales_quarter_hour: timeoff_only no read" on public.qsr_sales_quarter_hour as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_security_events: timeoff_only no read" on public.qsr_security_events;
create policy "qsr_security_events: timeoff_only no read" on public.qsr_security_events as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_service_stats: timeoff_only no read" on public.qsr_service_stats;
create policy "qsr_service_stats: timeoff_only no read" on public.qsr_service_stats as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_store_controls: timeoff_only no read" on public.qsr_store_controls;
create policy "qsr_store_controls: timeoff_only no read" on public.qsr_store_controls as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_store_settings: timeoff_only no read" on public.qsr_store_settings;
create policy "qsr_store_settings: timeoff_only no read" on public.qsr_store_settings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_tax_details_monthly: timeoff_only no read" on public.qsr_tax_details_monthly;
create policy "qsr_tax_details_monthly: timeoff_only no read" on public.qsr_tax_details_monthly as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_transfers: timeoff_only no read" on public.qsr_transfers;
create policy "qsr_transfers: timeoff_only no read" on public.qsr_transfers as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_transfers_manual: timeoff_only no read" on public.qsr_transfers_manual;
create policy "qsr_transfers_manual: timeoff_only no read" on public.qsr_transfers_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_variance_stat: timeoff_only no read" on public.qsr_variance_stat;
create policy "qsr_variance_stat: timeoff_only no read" on public.qsr_variance_stat as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_waste: timeoff_only no read" on public.qsr_waste;
create policy "qsr_waste: timeoff_only no read" on public.qsr_waste as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_waste_entries_manual: timeoff_only no read" on public.qsr_waste_entries_manual;
create policy "qsr_waste_entries_manual: timeoff_only no read" on public.qsr_waste_entries_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsr_waste_period_manual: timeoff_only no read" on public.qsr_waste_period_manual;
create policy "qsr_waste_period_manual: timeoff_only no read" on public.qsr_waste_period_manual as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "qsrsoft_backfill_cursor: timeoff_only no read" on public.qsrsoft_backfill_cursor;
create policy "qsrsoft_backfill_cursor: timeoff_only no read" on public.qsrsoft_backfill_cursor as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "recommendation_ledger: timeoff_only no read" on public.recommendation_ledger;
create policy "recommendation_ledger: timeoff_only no read" on public.recommendation_ledger as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "report_email_runs: timeoff_only no read" on public.report_email_runs;
create policy "report_email_runs: timeoff_only no read" on public.report_email_runs as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "report_email_settings: timeoff_only no read" on public.report_email_settings;
create policy "report_email_settings: timeoff_only no read" on public.report_email_settings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "report_subscriptions: timeoff_only no read" on public.report_subscriptions;
create policy "report_subscriptions: timeoff_only no read" on public.report_subscriptions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "review_overrides: timeoff_only no read" on public.review_overrides;
create policy "review_overrides: timeoff_only no read" on public.review_overrides as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "reviews: timeoff_only no read" on public.reviews;
create policy "reviews: timeoff_only no read" on public.reviews as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "roster_role_counts: timeoff_only no read" on public.roster_role_counts;
create policy "roster_role_counts: timeoff_only no read" on public.roster_role_counts as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "roster_statistics: timeoff_only no read" on public.roster_statistics;
create policy "roster_statistics: timeoff_only no read" on public.roster_statistics as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sage_findings: timeoff_only no read" on public.sage_findings;
create policy "sage_findings: timeoff_only no read" on public.sage_findings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sage_memory_kb: timeoff_only no read" on public.sage_memory_kb;
create policy "sage_memory_kb: timeoff_only no read" on public.sage_memory_kb as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sage_prompt_runs: timeoff_only no read" on public.sage_prompt_runs;
create policy "sage_prompt_runs: timeoff_only no read" on public.sage_prompt_runs as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sage_prompts: timeoff_only no read" on public.sage_prompts;
create policy "sage_prompts: timeoff_only no read" on public.sage_prompts as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sales_ledger_daily: timeoff_only no read" on public.sales_ledger_daily;
create policy "sales_ledger_daily: timeoff_only no read" on public.sales_ledger_daily as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "saved_correlations: timeoff_only no read" on public.saved_correlations;
create policy "saved_correlations: timeoff_only no read" on public.saved_correlations as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "sched_retention_marks: timeoff_only no read" on public.sched_retention_marks;
create policy "sched_retention_marks: timeoff_only no read" on public.sched_retention_marks as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "scoring_cutoffs: timeoff_only no read" on public.scoring_cutoffs;
create policy "scoring_cutoffs: timeoff_only no read" on public.scoring_cutoffs as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "scoring_cutoffs_history: timeoff_only no read" on public.scoring_cutoffs_history;
create policy "scoring_cutoffs_history: timeoff_only no read" on public.scoring_cutoffs_history as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "security_finding_actions: timeoff_only no read" on public.security_finding_actions;
create policy "security_finding_actions: timeoff_only no read" on public.security_finding_actions as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "security_findings: timeoff_only no read" on public.security_findings;
create policy "security_findings: timeoff_only no read" on public.security_findings as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "security_flagged_events: timeoff_only no read" on public.security_flagged_events;
create policy "security_flagged_events: timeoff_only no read" on public.security_flagged_events as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "security_rules: timeoff_only no read" on public.security_rules;
create policy "security_rules: timeoff_only no read" on public.security_rules as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "session_notes: timeoff_only no read" on public.session_notes;
create policy "session_notes: timeoff_only no read" on public.session_notes as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "shift_manager_monthly: timeoff_only no read" on public.shift_manager_monthly;
create policy "shift_manager_monthly: timeoff_only no read" on public.shift_manager_monthly as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "shift_manager_range: timeoff_only no read" on public.shift_manager_range;
create policy "shift_manager_range: timeoff_only no read" on public.shift_manager_range as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "smart_target_adjustments: timeoff_only no read" on public.smart_target_adjustments;
create policy "smart_target_adjustments: timeoff_only no read" on public.smart_target_adjustments as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "smg_comments: timeoff_only no read" on public.smg_comments;
create policy "smg_comments: timeoff_only no read" on public.smg_comments as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "smg_fullscale: timeoff_only no read" on public.smg_fullscale;
create policy "smg_fullscale: timeoff_only no read" on public.smg_fullscale as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "smg_voice_daypart: timeoff_only no read" on public.smg_voice_daypart;
create policy "smg_voice_daypart: timeoff_only no read" on public.smg_voice_daypart as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "smg_voice_performance: timeoff_only no read" on public.smg_voice_performance;
create policy "smg_voice_performance: timeoff_only no read" on public.smg_voice_performance as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "spot_check_ruler_notes: timeoff_only no read" on public.spot_check_ruler_notes;
create policy "spot_check_ruler_notes: timeoff_only no read" on public.spot_check_ruler_notes as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "squadle_checklist_records: timeoff_only no read" on public.squadle_checklist_records;
create policy "squadle_checklist_records: timeoff_only no read" on public.squadle_checklist_records as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_assessments: timeoff_only no read" on public.store_assessments;
create policy "store_assessments: timeoff_only no read" on public.store_assessments as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_demographics: timeoff_only no read" on public.store_demographics;
create policy "store_demographics: timeoff_only no read" on public.store_demographics as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_dt_hours: timeoff_only no read" on public.store_dt_hours;
create policy "store_dt_hours: timeoff_only no read" on public.store_dt_hours as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_labor_config: timeoff_only no read" on public.store_labor_config;
create policy "store_labor_config: timeoff_only no read" on public.store_labor_config as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_tax_rates: timeoff_only no read" on public.store_tax_rates;
create policy "store_tax_rates: timeoff_only no read" on public.store_tax_rates as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "store_vlh_config: timeoff_only no read" on public.store_vlh_config;
create policy "store_vlh_config: timeoff_only no read" on public.store_vlh_config as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "supabase_health_checks: timeoff_only no read" on public.supabase_health_checks;
create policy "supabase_health_checks: timeoff_only no read" on public.supabase_health_checks as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "target_overrides: timeoff_only no read" on public.target_overrides;
create policy "target_overrides: timeoff_only no read" on public.target_overrides as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "tasks: timeoff_only no read" on public.tasks;
create policy "tasks: timeoff_only no read" on public.tasks as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "turnover_monthly: timeoff_only no read" on public.turnover_monthly;
create policy "turnover_monthly: timeoff_only no read" on public.turnover_monthly as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "uber_eats_order_detail: timeoff_only no read" on public.uber_eats_order_detail;
create policy "uber_eats_order_detail: timeoff_only no read" on public.uber_eats_order_detail as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "uber_eats_payout_summary: timeoff_only no read" on public.uber_eats_payout_summary;
create policy "uber_eats_payout_summary: timeoff_only no read" on public.uber_eats_payout_summary as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "vlh_guide_hours: timeoff_only no read" on public.vlh_guide_hours;
create policy "vlh_guide_hours: timeoff_only no read" on public.vlh_guide_hours as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "weekly_count_day_overrides: timeoff_only no read" on public.weekly_count_day_overrides;
create policy "weekly_count_day_overrides: timeoff_only no read" on public.weekly_count_day_overrides as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));
drop policy if exists "yearly_targets: timeoff_only no read" on public.yearly_targets;
create policy "yearly_targets: timeoff_only no read" on public.yearly_targets as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));

-- Storage objects (report files, photos).
drop policy if exists "storage objects: timeoff_only no read" on storage.objects;
create policy "storage objects: timeoff_only no read" on storage.objects as restrictive for select to authenticated
  using (not (select public.is_timeoff_only_user()));

commit;
