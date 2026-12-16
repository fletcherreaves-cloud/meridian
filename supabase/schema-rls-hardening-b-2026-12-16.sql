-- 2026-12-16 data-access hardening, part B (owner list item 3). Adds the same RESTRICTIVE my_locs() store scope the
-- other ~117 store tables use (see cash_sheet_daily_loc_scope) to 39 tables that only had tenant-wide permissive policies.
-- Restrictive policies AND with the existing permissive ones, so nothing about who may do what changes; the rows a
-- restricted login can see/write simply narrow to its own stores. admin/owner (my_locs() IS NULL) are unaffected.
-- Four tables hold org-wide rows with a NULL loc (tasks 70/70, app_notifications 15/25, time_off_blackout_dates 1/1,
-- time_off_approval_routing 1/1): they keep their NULL-loc rows visible (a store scope can't classify them), flagged to the owner.
do $$
declare r record;
begin
  for r in select * from (values
    ('app_notifications','loc',true),('customer_complaints','loc',false),('daypart_tpph_targets','loc',false),
    ('eom_count_notifications','loc',false),('eom_item_disposition','loc',false),('equipment_survey_entries','loc',false),
    ('forecast_commit_history','loc',false),('forecast_commits','loc',false),('forecast_rolling_captures','loc',false),
    ('forecast_week_cache','loc',false),('new_store_launch_plan','loc',false),('qsr_checklist_submissions','loc',false),
    ('qsr_daily_activity','loc',false),('qsr_ebos_line_items','loc',false),('qsr_forms_completion','loc',false),
    ('qsr_forms_reviews','loc',false),('qsr_labor_summary','loc',false),('qsr_menu_item_activity','loc',false),
    ('qsr_menu_item_recipe','loc',false),('qsr_menu_items','loc',false),('qsr_menu_price_comparison','loc',false),
    ('qsr_peaks_sales','loc',false),('qsr_product_mix','loc',false),('qsr_product_outage','loc',false),
    ('qsr_raw_item_info','loc',false),('qsr_sales_mix','loc',false),('qsr_sales_quarter_hour','loc',false),
    ('qsr_service_stats','loc',false),('qsr_store_controls','loc',false),('qsr_store_settings','loc',false),
    ('reviews','reviewee_loc',false),('shift_manager_range','loc',false),('store_vlh_config','loc',false),
    ('tasks','loc',true),('time_off_approval_routing','loc',true),('time_off_blackout_dates','loc',true),
    ('time_off_exception_dismissals','loc',false),('time_off_temp_coverage','loc',false),('weekly_count_day_overrides','loc',false)
  ) as v(t,c,nullok)
  loop
    execute format('drop policy if exists %I on public.%I', r.t || '_loc_scope', r.t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated '
      'using ( ((select public.my_locs()) is null) or (ltrim(%I,''0'') in (select unnest((select public.my_locs())))) %s ) '
      'with check ( ((select public.my_locs()) is null) or (ltrim(%I,''0'') in (select unnest((select public.my_locs())))) %s )',
      r.t || '_loc_scope', r.t, r.c, case when r.nullok then format('or %I is null', r.c) else '' end,
      r.c, case when r.nullok then format('or %I is null', r.c) else '' end);
  end loop;
end $$;
