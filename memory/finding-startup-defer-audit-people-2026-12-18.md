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
- Status: the DDL could not be applied from this session (auto-mode classifier refused the Management API call); it must be applied before the tile works (until then the rpc errors and the tile just shows no Security Events rows).
  Verification still to run after applying: GM JWT sees only its own store's flags, owner JWT sees all, anon denied; compare live rpc output to the JS full path.

## What can change on Home (reported, deliberate)
- The Scanner Pulse tile no longer lists Manager Meal correlations (they were derived from the audit leg).
- The "People" data strip counts fewer rows (the deferred streams are not loaded).
- The four meal/manual-refund metrics lose only their last, deepest-history fallback on Home.  Not changed: `_wq` write queue, the v2 tail watermark, `_dropOpenDayFallbackRows`.

## Not done (next)
Levers 4 (bounded FOB / lifelenz_dar / graded_visits windows, triple manual-DAR read) and 5 (per-ds index rebuild in metric-source).  `mergeLifelenz*Delta` helpers stay exported and tested but have no startup caller.
