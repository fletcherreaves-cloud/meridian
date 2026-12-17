-- 2026-12-17 Home load: indexes for the four freshness probes.
--
-- Each probe is `select <col> from <table> order by <col> desc limit 1` (src/lib/supabase.js
-- loadQsr{InventorySummary,OnHand,VarianceStat,SecurityEvents}Freshness).  None of these columns had an index, so
-- every Home load sorted the whole table through the per-row RLS filter.  Measured as the owner (authenticated role,
-- real RLS, EXPLAIN ANALYZE, 2026-12-17):
--   qsr_onhand              Seq Scan 49,828 rows, top-N heapsort            875 ms
--   qsr_inventory_summary   Seq Scan 33,539 rows                            583 ms
--   qsr_variance_stat       Seq Scan 47,827 rows                            803 ms
--   qsr_security_events     Index Only Scan 759,600 rows + sort           1,308-5,988 ms
--   (GM test login: 120 / 86 / 102 / 2,789 ms)
-- (tenant_id, <col> DESC) lets the planner satisfy `tenant_id = (the caller's tenant)` as an index condition and read
-- the newest row first, then stop (Limit 1).  Expected plan: Index Scan using <idx> ... Limit, 1 row fetched.
-- Expected execution: < 5 ms for the three period tables and the security-events probe, owner and GM alike
-- (not measurable before the index exists; the wrapped-predicate numbers WITHOUT the index are in
-- schema-rls-wrap-functions-2026-12-17.sql: 21 / 56 / 26 ms owner, 29 / 72 / 29 ms GM).
--
-- HOW TO RUN: each statement is CREATE INDEX CONCURRENTLY, which cannot run inside a transaction block.  Run them
-- ONE AT A TIME (separate calls), not as one multi-statement batch.  IF NOT EXISTS makes each safe to repeat.  A
-- failed CONCURRENTLY build leaves an INVALID index behind: drop it (`drop index concurrently <name>`) and re-run.
-- Writes keep flowing during the build.  Sizes are small (the largest, qsr_security_events, is ~25-30 MB).
-- No row, policy or permission changes.

-- 1
create index concurrently if not exists qsr_onhand_tenant_updated_at_idx
  on public.qsr_onhand (tenant_id, updated_at desc);

-- 2
create index concurrently if not exists qsr_inventory_summary_tenant_updated_at_idx
  on public.qsr_inventory_summary (tenant_id, updated_at desc);

-- 3
create index concurrently if not exists qsr_variance_stat_tenant_updated_at_idx
  on public.qsr_variance_stat (tenant_id, updated_at desc);

-- 4
create index concurrently if not exists qsr_security_events_tenant_event_dt_idx
  on public.qsr_security_events (tenant_id, event_dt desc);

-- Not needed for audit_rows: the new windowed loader filters `date >= a and date < b`, which the existing
-- (date desc) index serves, and sorts at most a few thousand rows per window.

-- Verify after each build (expect indisvalid = true):
-- select indexrelid::regclass, indisvalid from pg_index where indexrelid::regclass::text like '%tenant_updated_at_idx'
--    or indexrelid::regclass::text = 'qsr_security_events_tenant_event_dt_idx';

-- OPTIONAL, NOT MEASURED (hypothesis from the owner's note): store-scoped logins filter `ltrim(loc,'0') IN (my_locs())`,
-- which no plain `loc` index can serve. After the policy rewrite, re-measure a GM login first: GM probes were already
-- 29-72 ms with the wrap alone, so these may be unnecessary. If a GM list read is still slow, add one at a time:
-- create index concurrently if not exists qsr_onhand_ltrim_loc_idx on public.qsr_onhand ((ltrim(loc, '0')));
-- create index concurrently if not exists audit_rows_ltrim_loc_date_idx on public.audit_rows ((ltrim(loc, '0')), date desc);
-- create index concurrently if not exists lifelenz_schedule_ltrim_loc_idx on public.lifelenz_schedule ((ltrim(loc, '0')));
