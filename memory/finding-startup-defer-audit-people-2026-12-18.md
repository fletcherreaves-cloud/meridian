# Startup audit levers 1-3: defer auditRows + LifeLenz people streams, slim the snapshot (v6.255, 2026-12-18)

From the startup audit (second open ~573 requests / ~229 MB decoded; fresh ~666 / ~308 MB; live heap ~280 MB after GC but ~700-780 MB peak; a ~129 MB OPFS
snapshot restored on every open).  Fletcher approved levers 1-3.

## What changed
1. **auditRows is explicit-only** (`metric-source.js` `EXPLICIT_ONLY_SOURCES`).  A metric chain that merely lists it (empMealAmt, mgrMealAmt, manualRefAmt,
   mgrMealCnt carry it LAST) no longer triggers the ~76k-row fetch, not even after Home settles.  Explicit callers (`ensureLazyFill('auditRows')`):
   Register Audit tab + digest tile (already), and now Data Manager's panel (its coverage rows and the Security Events manual-pull trigger read the rows).
2. **LifeLenz people streams deferred.**  `_stComplianceAudit` / `_stEmployeePerformance` / `_stPayrollReadiness` are gone from the T2 stages (their watermark keys
   too).  Four new lazy-fill sources (`complianceAuditRows`, `complianceAuditDailyRows` sharing one fetch, `employeePerformanceRows`, `payrollReadinessRows`) load
   when Labor Tools' Compliance Audit / Employee Performance panels open (Loading note while pending) and, for the daily compliance rollup, when Signals'
   lab/scanner/builtin/correlation tabs open.  Payroll Readiness has no consumer or freshness entry today.
   Freshness: one-row probes (`loadLifeLenzComplianceAuditFreshness`/`...EmployeePerformanceFreshness`, stage `T2 peopleFreshness`) feed `complianceAuditFreshnessRows` /
   `employeePerformanceFreshnessRows`; the two STREAMS entries read those fields.  Same dateField, so the verdict equals the full-row one (tested).
3. **Snapshot v8** (`db/index.js`): `audit`, `complianceAudit`, `employeePerformance`, `payrollReadiness` are not written and are ignored on restore in any version.
   Decision: an older (v2-v7) file is NOT discarded wholesale -- everything else in it restores and it is rewritten without the four on the next save.  Dropping it
   wholesale would force one fresh-device-sized reload on every phone; ignoring just the fields drops them cleanly without that.  The legacy IDB fallback path is untouched.

## Keeping the Security Events flags on Home (Fletcher: "Keep flags on Home")
The Manual Pull Needed tile's Security Events rows come from `computeTargetAwareRegisterFlags` over the trailing 42 days of audit_rows.  Fetching those rows was
~15 paged requests (~1.2 MB narrow); instead `supabase/schema-register-audit-flag-summary-2026-12-18.sql` adds **`register_audit_flag_summary(p_targets, p_window_days,
p_floor, p_egregious_multiple, p_rep_min_days, p_rep_share)`** (SECURITY INVOKER so audit_rows RLS applies; read-only; execute granted to `authenticated`), which does the
same math in SQL and returns ONE ROW PER FLAGGED EMPLOYEE (`loc, risk, flags[{m,k}]`, no names).  Live estimate with default targets: 832 employees, 477 flagged,
28 stores, ~55 KB, one request.  Constants and per-store (override-aware) targets are passed from JS, so JS stays the single source of truth; the client rolls the rows up with
the SAME `rollupSecurityFlags` the full path uses (reason labels are now sorted so both paths print identically).
- Home tile: after `ds.streamsLoading === false`, one rpc; result lives in component state only (never in ds -> not read by metric chains or the Scanner).
- Full `auditRows` loaded (Data Manager / Register Audit) -> the engine uses them and ignores the light rows (alternatives, never summed).
- Tests: `dispatch-register-flag-summary-2026-12-18` runs the REAL SQL in PGlite over random rows and compares to the JS full path (identical per-store flags/counts/severities/reason text,
  padded and unpadded loc mixed); the real tile shows the flags from the rpc with no audit_rows read; no double count.  PGlite is not in package.json, so (1) skips where it is absent (CI).
- Status: applied live 2026-12-18 (HTTP 201) by the coordinator with the owner's OK.  Verified: SECURITY INVOKER + stable; `anon` has no EXECUTE (anon rpc -> 401 `42501`); `authenticated` does.
- Verified through real RLS (anon key + signed-in JWTs of throwaway users, never service role): an owner-role JWT gets 475 flag rows across 27 stores; a GM JWT scoped to one store gets only that store (28 rows) and
  can only read that store's audit_rows; anon is denied.  Throwaway users and their app_panel_sessions rows deleted afterwards.
- Live equivalence on current data with the REAL targets the Home tile passes (captured from the running app): per-employee (risk, flags) multisets are identical for every store in the tile's list
  (475 = 475, 0 mismatching stores), per-store triggers identical for the owner (27 stores, 27 red) and for the GM (1 store).  The audit rows also contain one store that is not in the tile's store list; the JS
  full path counts 2 flagged employees there (477 total) and its rollup drops them, the rpc skips that store (p_targets has no entry).  "28 stores" in the earlier estimate was that extra store; the tile shows 27.
  Default vs real targets produced the same 475 flagged employees here, so the earlier 28 vs 27 gap was the extra store, not targets.  Home's "30 flags" = 27 Security Events stores + 3 tolerance/visit flags.
- Home tile, base 6.253 (full auditRows) vs this branch (rpc), 3 runs: same 27 stores, same flagged-employee count and metric label set per store in every run, "30 flags" in both.  Light query: 1 request, 60,976 bytes
  (475 rows), ~0.5 s; the base loaded audit_rows in ~97 requests / ~60 MB.

## What can change on Home (reported, deliberate)
- The Scanner Pulse tile no longer lists Manager Meal correlations (they were derived from the audit leg).
- The "People" data strip counts fewer rows (the deferred streams are not loaded).
- The four meal/manual-refund metrics lose only their last, deepest-history fallback on Home.  Not changed: `_wq` write queue, the v2 tail watermark, `_dropOpenDayFallbackRows`.

## Not done (next)
Levers 4 (bounded FOB / lifelenz_dar / graded_visits windows, triple manual-DAR read) and 5 (per-ds index rebuild in metric-source).  `mergeLifelenz*Delta` helpers stay exported and tested but have no startup caller.
