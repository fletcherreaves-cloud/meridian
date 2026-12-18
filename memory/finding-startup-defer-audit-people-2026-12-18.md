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

## What can change on Home (reported, deliberate)
- The "Manual Pull Needed" tile's **Security Events** triggers come from register-audit employee flags (`manual-pull-triggers.js` `computeSecurityEventsTrigger`).
  Without audit rows loaded they do not appear on Home until Register Audit data has been loaded in the session.  The tolerance- and visit-readiness-based triggers are unaffected.
- The four meal/manual-refund metrics lose only their last, deepest-history fallback on Home (see the measurement in the PR).
- Not changed: `_wq` write queue, the v2 tail watermark, `_dropOpenDayFallbackRows`.

## Not done (next)
Levers 4 (bounded FOB / lifelenz_dar / graded_visits windows, triple manual-DAR read) and 5 (per-ds index rebuild in metric-source).  `mergeLifelenz*Delta` helpers stay exported and tested but have no startup caller.
