-- 2026-12-17 Home load root cause: RLS predicates that call STABLE functions per ROW.
--
-- MEASURED (owner login, authenticated role, real RLS, EXPLAIN ANALYZE): `tenant_id = current_tenant_id()` is NOT
-- hoisted by the planner. current_tenant_id() is SECURITY DEFINER (so it can never be inlined) and a STABLE call
-- inside a Seq Scan filter is re-run for every row scanned. Each call is a profiles lookup (~35 us per call with the
-- Dec 16 `SET search_path` pin, ~27 us without it). Same filter written `= (select current_tenant_id())` becomes one
-- InitPlan evaluated once: 50k calls 1774 ms -> 54 ms.
-- Owner login, `select count(*)` over every table of 3k-120k rows (40 tables): 103 s in total. The tables whose
-- policy does not call a function per row (lifelenz_dar, qsr_dar_manual, forecast_rolling_captures) answered 17k-69k
-- rows in 16-185 ms. pg_stat_user_tables shows `profiles` with ~115 M seq scans: those calls are what keeps the DB
-- busy and makes every Home request queue behind the others.
--
-- FIX (Supabase's "wrap functions in select" pattern, SAME access semantics): every policy clause that calls one of
-- the zero-argument STABLE helpers below is re-stated with the call wrapped as `(select fn())`, so the function is
-- evaluated once per statement instead of once per row. WHO can read/write does not change: same predicate, same
-- roles, same command, same PERMISSIVE/RESTRICTIVE flag (ALTER POLICY changes only USING / WITH CHECK text).
--
-- Only STABLE zero-argument functions are touched (pg_proc.provolatile = 's' for each, checked 2026-12-17):
--   public.current_tenant_id, public.get_my_role, public.can_edit_official_targets, public.is_my_developer,
--   public.is_my_active_developer, auth.uid, auth.role.
-- Left alone on purpose: is_time_off_admin(uuid default) / is_time_off_balance_approver() / role_level(text) /
-- review_role_to_ladder(text) / person_oversees_loc(...) (arguments or not a plain per-session constant), and
-- my_locs() which is ALREADY wrapped in every policy (that is why the GM path was already fast).
--
-- Idempotent: a clause with no unwrapped call is skipped, so a second run changes nothing (notice prints 0).
-- Plain DO block, ONE transaction, no CONCURRENTLY (cannot be combined with the index file). ALTER POLICY takes a
-- ShareUpdateExclusive lock only; reads and writes keep flowing.
--
-- Before running, save the current text for rollback:
--   select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public';
-- After running, the verification query at the bottom must return 0.

do $wrap$
declare
  fns text[] := array['current_tenant_id','get_my_role','can_edit_official_targets','is_my_developer','is_my_active_developer'];
  pol record;
  f text;
  q_old text; w_old text; q_new text; w_new text;
  n_changed int := 0;
begin
  for pol in
    select c.relname, p.polname,
           pg_get_expr(p.polqual,      p.polrelid) as q,
           pg_get_expr(p.polwithcheck, p.polrelid) as w
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
     where c.relnamespace = 'public'::regnamespace
  loop
    q_old := pol.q; w_old := pol.w; q_new := q_old; w_new := w_old;
    foreach f in array fns loop
      if q_new is not null then
        q_new := regexp_replace(q_new, '(?<!SELECT )(?<![A-Za-z0-9_.])' || f || '\(\)', '(SELECT public.' || f || '())', 'g');
      end if;
      if w_new is not null then
        w_new := regexp_replace(w_new, '(?<!SELECT )(?<![A-Za-z0-9_.])' || f || '\(\)', '(SELECT public.' || f || '())', 'g');
      end if;
    end loop;
    foreach f in array array['uid','role'] loop
      if q_new is not null then
        q_new := regexp_replace(q_new, '(?<!SELECT )(?<![A-Za-z0-9_.])auth\.' || f || '\(\)', '(SELECT auth.' || f || '())', 'g');
      end if;
      if w_new is not null then
        w_new := regexp_replace(w_new, '(?<!SELECT )(?<![A-Za-z0-9_.])auth\.' || f || '\(\)', '(SELECT auth.' || f || '())', 'g');
      end if;
    end loop;

    if q_new is distinct from q_old then
      execute format('alter policy %I on public.%I using (%s)', pol.polname, pol.relname, q_new);
      n_changed := n_changed + 1;
    end if;
    if w_new is distinct from w_old then
      execute format('alter policy %I on public.%I with check (%s)', pol.polname, pol.relname, w_new);
      n_changed := n_changed + 1;
    end if;
  end loop;
  raise notice 'wrapped function calls in % policy clauses', n_changed;
end
$wrap$;

-- Verification (expect 0 rows after the DO block; before it, several hundred (445 USING clauses alone in a read-only dry run of the same regexes)):
-- select count(*) from pg_policies where schemaname = 'public'
--   and (coalesce(qual,'') || ' ' || coalesce(with_check,''))
--       ~ '(?<!SELECT )(?<![A-Za-z0-9_.])(current_tenant_id|get_my_role|can_edit_official_targets|is_my_developer|is_my_active_developer|auth\.uid|auth\.role)\(\)';
