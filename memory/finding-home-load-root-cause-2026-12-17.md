# Home load root cause -- card req-1797517740001, 2026-12-17 (Osei, PR 1 of 2)

PR 1 = items 4, 5, 6, 7 (root cause). PR 2 = items 1-3 (last-visit view, per-role first paint, calmer loading) -- NOT started.
Harness recipe: memory/finding-aag-third-check-load-race-2026-12-15.md, but through REAL RLS: the Maria Chen GM test login's JWT
(admin generate_link -> verify, as sec/h.mjs does) on the anon key, read-only, writes answered locally.

## Item 6 -- why every request is slow: RLS predicates call STABLE functions once per ROW
Measured as the owner (authenticated role, EXPLAIN ANALYZE) -- `select updated_at from qsr_onhand order by updated_at desc limit 1`:
`Seq Scan ... Filter: (... AND tenant_id = current_tenant_id())`, 49,828 rows, 875 ms.
- `current_tenant_id()` is SECURITY DEFINER, so it can never be inlined, and a STABLE call in a scan filter is re-run per row. Each call is a
  profiles lookup. 50,000 calls: 1774 ms as deployed (SET search_path pin), 1381 ms without the pin, 54 ms as `(select current_tenant_id())`.
  (An invoker, inlinable copy was WORSE: 17.7 s, because profiles RLS then runs per call -- do not "fix" this by dropping SECURITY DEFINER.)
- 40 tables of 3k-120k rows, `select count(*)` as the owner: 103 s total. The tables whose policy does not call a function per row
  (lifelenz_dar 17k rows 16 ms, qsr_dar_manual 54k 84 ms, forecast_rolling_captures 69k 185 ms) are 10-100x faster per row.
- pg_stat_user_tables: `profiles` ~115 M seq scans -- those calls are the DB CPU the whole app queues behind.
- Policy inventory (pg_policies, public): unwrapped calls -- current_tenant_id 617 uses / 148 tables, get_my_role 77 / 37, auth.uid 72 / 31,
  auth.role 16 / 8, can_edit_official_targets 18 / 5, is_my_developer 2, is_my_active_developer 1. my_locs() is already wrapped
  everywhere (why the GM path is faster than the owner path).
- WHAT IS NOT PROVEN: the "4x slower than Dec 13" delta. pg_stat_statements was reset 2026-12-15 20:20 UTC and the Dec 13 policy text is not
  recoverable, so I cannot replay Dec 13. What the measurements do show: the SET search_path pin added Dec 16 (rls-hardening C) costs a measured
  +28% per call; the Dec 15/16 loc_scope policies added a restrictive clause per table (cheap, wrapped); row counts have kept growing
  (qsr_security_events 759,600 rows, audit_rows 75,945). The per-row call is the dominant cost either way and the fix removes it.
- Fix: supabase/schema-rls-wrap-functions-2026-12-17.sql -- one idempotent DO block rewriting every unwrapped zero-arg STABLE call to
  `(select fn())`. Read-only dry run of the same regexes: 445 USING clauses change (plus WITH CHECKs). Same predicate, roles, command,
  permissive/restrictive flag. NOT applied by me (DDL; an attempted rolled-back trial was refused by the permission classifier, correctly).
- Expected, measured without the index by running the wrapped predicate as the postgres role with the user's claims:
  | probe | owner before -> after | GM before -> after |
  | qsr_onhand | 875 -> 21 ms | 120 -> 29 ms |
  | qsr_inventory_summary | 583 -> 56 ms | 86 -> 72 ms |
  | qsr_variance_stat | 803 -> 26 ms | 102 -> 29 ms |
  | qsr_security_events | 1,308-5,988 -> ~2,300 ms (sort of 759,600 rows remains) | 2,789 ms -> needs the index |
  With schema-home-load-indexes-2026-12-17.sql (tenant_id, col desc): expected < 5 ms each (not measurable before the index exists).

## Side finding (not changed): qsr_security_events has NO my_locs() restrictive scope
Only "qsr_security_events: gated read" (tenant + role gate). A GM with the reveal flag on reads every store's events. Not weakened or changed
here; it belongs in the RLS hardening list (the 39-table loc_scope pass skipped it).

## Item 5 -- audit_rows on Home
Who: At a Glance's Controls tile resolves empMealAmt/mgrMealAmt/manualRefAmt/mgrMealCnt through metric-source.js, whose chains list auditRows
LAST but trigger its lazy fill on ANY resolve. Result in the GM harness: 38-41 audit_rows requests right at the end of the load.
Deep offset pages are the 500s: as owner, `order by date desc offset 29000 limit 1000` = 1,466 ms (GM 719 ms).
- metric-source.js: `holdImplicitLazyFill` -- implicit demand for auditRows is remembered during the Home load and replayed when Home settles
  (App releases it on allStreamsReady / done / stall). Explicit `ensureLazyFill` (Register Audit panel etc.) is never held.
- supabase.js: `loadAuditRows` -> `_pagedByDateWindows` (10-day windows, unique-key order, offsets only inside a window, no count head).
- Open: the replay still fires one background fill after Home settles when any chain resolves. Gap-gating it (only demand when an earlier tier
  leaves a closed day unresolved) is the clean follow-up; not done because a resolver cannot tell "no row" from "not loaded yet" without more
  plumbing.

## Item 4 -- probes
Four stages moved into T2_BACKGROUND_STAGES (startup-tiers.js, with the keys each writes; the closure-walk test already guards them) --
all four streams are `paused: true` in STREAMS and only feed stream-freshness (allStreamsReady-gated) and the Data Manager panel.
Indexes in schema-home-load-indexes-2026-12-17.sql (CREATE INDEX CONCURRENTLY, one at a time).

## Item 7 -- requests per load (GM harness, one fresh context per run)
Baseline origin/main: 186 requests. By table: audit_rows 38, pending_reports 27 (22 are single-row `file_data` legacy fallbacks of the
cross-device manual-report sync, which re-downloads every unsynced file on a new device), org_config 7 (each 0.5-0.9 s -- its policy is the
widest OR in the schema), then 2-5 each. Exact duplicate GETs: only 3 -- a generic in-flight dedupe is NOT worth it.
Change: the five background ingest paths in App's mount effect (email-report auto-ingest, VOICE / Conversion / Oil PDFs, cross-device sync) now
`await` a Home-settled gate (60 s backstop). Not changed: org_config is read by 6+ modules with their own `eq('key')` -- a shared coalescer
is the next step.

## Measured before/after, code only (GM test login through real RLS, DB unchanged -- the two SQL files were NOT applied when these ran)
Two fresh-context loads each, origin/main vs this branch, same data, same minute (vite on :4412 vs :4411; restart vite after file edits -- a
stale transform cache served the pre-edit App.js on the first "after" pass and under-reported the ingest deferral).
| | origin/main | this branch |
| T1 (app usable) | 2.8 / 2.9 s | 2.9 / 2.5 s |
| homeReady (T2 home-critical) | 6.6 / 7.5 s | 4.5 / 4.3 s |
| requests issued before the load settled | 166 / 166 | 108 / 115 |
| audit_rows requests before settle | 38 / 38 | 0 / 0 |
| pending_reports requests before settle | 20 / 20 | 0 / 0 |
| avg request time before settle | 480 / 502 ms | 428 / 310 ms (noisy: shared DB) |
| HTTP 5xx or aborted | 0 | 0 |
The deferred audit_rows / pending_reports requests still run once, after settle (total per session is unchanged: ~185 -> ~183).
NOT measured: an admin/owner HTTP load (minting a session for a real person's account was out of scope; the owner path was measured with
EXPLAIN ANALYZE only), and anything on Fletcher's phone.
