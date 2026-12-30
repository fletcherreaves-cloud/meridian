// @ts-nocheck
// ── Metric source resolver (auto-first, single global implementation) ─────────
// ONE place that knows, for each operational metric, WHERE its per-(loc,date) value
// comes from and in what priority.
//
// ORDER IS AUTO-FIRST. Every chain lists the auto/emailed cloud streams first and the
// manual-upload streams LAST, as last-resort fill only. This is the standing rule, and
// until 2026-08-08 the resolver violated it in 30 of its 35 chains — this header used to
// say the opposite ("manual uploads first... then the auto-synced streams as a fallback").
//
// WHY IT MATTERS, MEASURED: `labor_rows` (manual Labor Report) had no data newer than
// 2026-07-23 while `qsr_daily_activity_rollup` carried all 27 stores through 2026-08-08.
// With laborRows ahead of the auto stream, every metric it touched preferred a stale value
// on any day both covered, and went blank entirely on the 16 days only the cloud had.
//
// A manual row being IN Supabase does not make it auto. labor_rows / ops_rows / ctrl_rows /
// audit_rows all have loaders, but they are POPULATED by an upload, so they go stale the
// moment the owner stops uploading. What matters is what FEEDS the table, not where it lives.
//
// Panels should read metrics through metricDaily / metricAvg instead of each filtering
// `ds.laborRows`/`ds.ctrlRows` itself — which is exactly why "recent windows look empty"
// kept cropping up (a manual-only read shows blank when only auto data exists).
//
// This complements engine/vs-ly.js (which owns the matched-day CURRENT-vs-LAST-YEAR math
// for sales/gc). Together they are the standing global system for sourcing operating data.
//
// Adding a metric = add one line to METRIC_SOURCES. `mode`:
//   'pos' — a real value is > 0 (sales, gc, speed times, %s that are never legitimately 0)
//   'any' — 0 / negative are legitimate (cash O/S, T-Reds, OT hours, discounts)
//
// `direction` (dispatch #77, 2026-08-23) — the ONE place a metric's "which way is good" now
// lives. Before this, direction was declared independently in at least 8 places across the
// app (src/views/store-dash.js x2, analytics.js x2, store-analytics.js, one-pager-data.js,
// at-a-glance.js, bullseye-tile.js) under two flag names (`lowerBetter` and the inverse
// `higherBetter`), and three metrics contradicted themselves: Labor %, R2P, and Discount %
// each had at least one site claiming the opposite direction from every other site — R2P's
// own store-dash.js table even contradicted its OWN sibling table, whose label literally
// read "R2P (lower=better)". Owner-ruled 2026-08-23, all three: lower-better, no two-sided
// third state ("labor has a target, for simplification, at/below is good and over is bad").
// Full adjudication, the cross-reference table, and what was deliberately left unresolved:
// memory/dispatch-77.md.
//
// Two states only — `'lower' | 'higher'`, omitted (undefined) when direction genuinely isn't
// settled. Two metrics are DELIBERATELY left unset, not overlooked:
//   - `park` — 2 of the 4 sites that declared it treat it as a fixed lower-better metric, but
//     2 others already treat it as having NO single direction (`higherBetter:null` /
//     `'range'`). This isn't a guess call: `engine/pipeline.js` (#181, 2026-08-11) already
//     REMOVED park from readiness scoring after a real 27-store quadrant measurement (park% x
//     OEPE) showed the district's heaviest parkers also beat the median on flow, refuting a
//     single-axis "less parking is always better" read. Diagnosed via
//     `engine/park-oepe-quadrant.js`, not a direction flag — do not re-add one here without
//     redoing that measurement.
//     Owner-confirmed 2026-08-23, and this is WHY the two are consistent, not a coincidence:
//     McDonald's official target is a 12-16% BAND. "Generally at or near target on either side
//     is viewed as healthy. Too low, not good — not moving cars at the DT present window,
//     equates to slower service. Too much can be viewed as operations issues with getting food
//     ready or struggling to move cars (could be staffing, lack of manager floor control, or any
//     number of other issues)." Also: "it has been covered before and I don't want to introduce
//     yet another method" — so this stays excluded from ranking rather than getting a bespoke
//     band-aware treatment here; a range/target-relative method already exists elsewhere
//     (`store-analytics.js`'s `'range'` sentinel) for whoever needs it.
//   - `actVsNeed` — a SIGNED hour gap (actual − needed), not a monotone quantity: the file's
//     own comment above this key says overstaffed and understaffed are both worth seeing, and
//     "closer to zero" isn't expressible as lower/higher. The one site that declared it
//     (`store-dash.js`, `lowerBetter:false`) isn't corroborated anywhere else, so it was not
//     carried forward.
// Migration is explicitly out of scope for #77: the 4 existing panel-side direction tables
// (~86 sites) still carry their own flags and were NOT touched except the 3 owner-confirmed-
// wrong values above. What must not happen is a NINTH declaration site — any new consumer
// (the Top/Bottom Performers panel, and anything after it) reads `direction` from here.

// Streams POPULATED BY A MANUAL UPLOAD. Each has a Supabase loader and a table, so being
// cloud-readable is not the test — what feeds it is. These three are written by the parsers
// in src/parsers/index.js (parseLaborData / parseOpsData / parseCtrlData), and audit_rows by
// the Register Audit upload. Everything else (qsrActSummaryRows, glimpseRows, cashRows,
// salesLedgerRows, opsCashRows, opsLaborRows, opsServiceRows, schedRows) is auto-pulled or
// emailed and stays current without anyone touching it.
//
// This is the single source of truth for the ordering rule, and metric-source-order.test.js
// asserts against it: no chain may place a manual stream ahead of an auto one.
// opsSalesRows (ops_sales_daily, 2026-12-15) is the Operations Report's Sales sheet -- the same owner-uploaded
// workbook as opsRows/ctrlRows (email handler or manual upload), so it is classified with them.
export const MANUAL_FED_SOURCES = Object.freeze(['laborRows', 'opsRows', 'opsSalesRows', 'ctrlRows', 'auditRows', 'fobRows', 'darManualDailyRows']);

import { lifelenzDayComplete } from './lifelenz-dar-daily.js';
import { onDeviceCacheClear } from '../lib/device-cache-registry.js';

const _dk = d => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

// srcs are tried in order; first source with a usable value for that day wins.
export const METRIC_SOURCES = {
  // Sales / guests — sales & gc also flow through vs-ly.js for the matched-day comparison.
  // lifelenzDarDailyRows.netSales added 2026-11-18 (real measurement, not a guess): LifeLenz's
  // own net_sales reconciles against QSRSoft's product_sales to -0.04% in aggregate (28 stores,
  // one full day, missing_actuals-settled hours only) — i.e. LifeLenz's "net sales" field is
  // actually the same quantity this app's `sales` metric already means, despite the name
  // mismatch across vendors (QSRSoft's OWN net_sales field is a different, consistently
  // ~0.5-1.6% HIGHER number that does NOT reconcile the same way — see
  // memory/finding-lifelenz-dar-schema-2026-11-17.md's Phase 3 section for the full table).
  // Ordered after qsrActSummaryRows (the longer-standing, richer auto source) and before
  // laborRows (manual, last-resort) per the standing auto-before-manual rule.
  // opsSalesRows (ops_sales_daily, 2026-12-15) is the LAST leg of `sales` and `gc`: fill-only, behind every auto
  // stream AND the other manual ones, so a day that already has auto data resolves exactly as before and no
  // settled-first exception is needed (it is classified manual in MANUAL_FED_SOURCES). Its exactness is used where it
  // matters instead: loadQsrActSummary's store-day reconcile prefers its Product Sales/STW GC over the ledger estimate.
  sales:     { mode: 'pos', direction: 'higher', srcs: [['qsrActSummaryRows', 'sales'], ['qsrActSummaryRows', 'allNetSales'], ['lifelenzDarDailyRows', 'netSales'], ['laborRows', 'sales'], ['darManualDailyRows', 'sales'], ['opsSalesRows', 'sales']] },
  // lifelenzDarDailyRows.transactions added 2026-11-18 — owner decision: use LifeLenz DAR for
  // the metrics it covers as-is (practicality over a full per-field reconciliation project,
  // unlike `sales` above which got the real measurement first). A UI disclaimer covers the
  // resulting small variance against QSRSoft. See memory/finding-lifelenz-dar-schema-2026-11-17.md.
  // (opsSalesRows: STW GC from the Operations Report -- last leg, same reasoning as `sales` above.)
  gc:        { mode: 'pos', direction: 'higher', srcs: [['qsrActSummaryRows', 'gc'], ['glimpseRows', 'gc'], ['lifelenzDarDailyRows', 'transactions'], ['laborRows', 'gc'], ['darManualDailyRows', 'gc'], ['opsSalesRows', 'gc']] },
  // Projected (plan) guests / sales per day — QSRSoft's own forecast (DAR proj_total_transactions
  // / proj_sales_dollars). The "what the store should deliver" baseline. projSales drives the
  // One-Pager GC/sales-to-plan opportunity ($ shortfall vs plan — bounded + sane).
  // schedRows.fcstTCs / fcstSales added 2026-12-17 (owner decision, QSRSoft re-wire follow-up): QSRSoft's projection stops
  // at 2026-11-17 with the retired DAR pull. LifeLenz's own schedule forecast (lifelenz_schedule.fcst_tcs / fcst_sales) is the
  // same series for most stores -- within 0.1% on 87.1% of 435 store-days, Nov 1-16, service role -- and differs on seven
  // stores (31357 on all 16 days, 10034, 37566, 38609, 43380, 44689, 6838 on some). QSRSoft's value wins any day it has one.
  projGC:    { mode: 'pos', srcs: [['qsrActSummaryRows', 'projGC'], ['schedRows', 'fcstTCs']] },
  projSales: { mode: 'pos', srcs: [['qsrActSummaryRows', 'projSales'], ['schedRows', 'fcstSales']] },
  // Speed of service — manual Ops Report, else emailed Daily Glimpse.
  // ── Dispatch #153 (2026-08-27) — OEPE/R2P raw numerator/denominator legs ────────────────
  // qsrActSummaryRows already carries the exact raw components _finalizeQsrAct/oepeSeconds()
  // (src/utils/oepe.js) use to compute the precomputed `oepe`/`r2p` fields on that same row —
  // _dtTotal/_dtStore/_dtHeldTime/_dtCars (dt_untilserve/dt_untilstore/dt_heldtime/dt_trans_cnt,
  // summed per day) for OEPE, and _fcServe/_fcDrawer/_fcCnt (fc_untilserve/fc_untilclosedrawer/
  // fc_trans_cnt) for R2P. Exposed here as their own chains so metricSumRatio (below) can sum
  // the SAME raw legs across a range instead of averaging each day's already-divided rate —
  // the fix for the measured completeness bug: `qsr_daily_activity_rollup` always carries the
  // full 24-hour_slot shape even for a day still in progress (future hours zero-filled, not
  // absent), so an in-progress day is structurally indistinguishable from a complete one and
  // was blending into "this week" with FULL weight under mean-of-daily. Live-measured
  // 2026-08-27 (service-role Supabase REST, store 3708): dt_trans_cnt on 2026-08-26 sat at
  // 744 vs a projected 1,061 (70.1% of plan, an in-progress day) yet its own-day R2P read
  // 92.3s vs 129.7–255.6s the rest of that 8-day window — the exact completeness artifact.
  // mode:'any' throughout (not 'pos'): a genuine $0/zero-held-time day is common (most days
  // have no parked cars) and 'pos' would silently drop it from the derive's date set —
  // the same zero-discarding class already fixed for park/kvsHealthy (#150/#178) — corrupting
  // the sum by dropping days where the numerator component is legitimately 0, not missing.
  dtUntilServeUs: { mode: 'any', srcs: [['qsrActSummaryRows', '_dtTotal']] },
  dtUntilStoreUs: { mode: 'any', srcs: [['qsrActSummaryRows', '_dtStore']] },
  dtHeldTimeUs:   { mode: 'any', srcs: [['qsrActSummaryRows', '_dtHeldTime']] },
  dtTransCnt:     { mode: 'any', srcs: [['qsrActSummaryRows', '_dtCars']] },
  fcUntilServeUs:      { mode: 'any', srcs: [['qsrActSummaryRows', '_fcServe']] },
  fcUntilClosedDrawerUs: { mode: 'any', srcs: [['qsrActSummaryRows', '_fcDrawer']] },
  fcTransCnt:     { mode: 'any', srcs: [['qsrActSummaryRows', '_fcCnt']] },
  // Numerator legs, pre-scaled to seconds (÷1000 factors linearly through a later Σ, so summing
  // these across days then dividing by Σcnt is identical to summing the raw components first —
  // same "Σµs / Σtrans / 1000 = sec either way" property src/utils/oepe.js's own comment states).
  oepeNumSec: { mode: 'any', derive: { inputs: ['dtUntilServeUs', 'dtUntilStoreUs', 'dtHeldTimeUs'],
               fn: (tot, store, held) => (tot - store - held) / 1000 } },
  r2pNumSec:  { mode: 'any', derive: { inputs: ['fcUntilServeUs', 'fcUntilClosedDrawerUs'],
               fn: (serve, drawer) => (serve - drawer) / 1000 } },
  // KVS Time's raw legs (dispatch #221 — the gap #153 left: oepe/r2p got Sum/Sum, kvst didn't).
  // _mfyTime/_mfyCnt are already summed per (loc,dt) by supabase.js's DAR loader (mfy1_untilserve+
  // mfy2_untilserve, mfy1_trans_cnt+mfy2_trans_cnt — same reducer as _dtTotal/_dtCars above), and
  // exposed on the SAME qsrActSummaryRows row shape — confirmed by reading both _finalizeQsrAct
  // (hourly path) and _qsrActFromSummed (rollup-table path) in supabase.js: both carry
  // _mfyTime/_mfyCnt through unchanged via `...r` spread onto the final row.
  // kvstNumSec pre-scales to seconds HERE (one place), matching oepeNumSec/r2pNumSec's own
  // pre-scaled-numerator shape — deliberately NOT deferred to kvst's derive.fn below. That choice
  // is load-bearing, not cosmetic: metricSumRatio (below) sums numKey/denKey RAW and never calls
  // the ratio metric's own derive.fn, so if the /1000 lived only in kvst's fn, Sum/Sum would read
  // 1000x too large. Ground truth for the arithmetic is supabase.js's existing
  // `kvst: r._mfyCnt > 0 ? r._mfyTime / r._mfyCnt / 1000 : null` — kvstNumSec = _mfyTime / 1000
  // reproduces that exactly once kvst's derive.fn below does plain num/cnt.
  kvstMfyTimeUs: { mode: 'any', srcs: [['qsrActSummaryRows', '_mfyTime']] },
  kvstTransCnt:  { mode: 'any', srcs: [['qsrActSummaryRows', '_mfyCnt']] },
  kvstNumSec:    { mode: 'any', derive: { inputs: ['kvstMfyTimeUs'], fn: (ms) => ms / 1000 } },
  // OEPE — manual Ops Report, then emailed Daily Glimpse, then the cloud-fresh DAR-derived
  // OEPE = (dt_untilserve − dt_untilstore − dt_heldtime) ÷ dt_trans_cnt, excluding parked/held
  // time (#183, reconciled r=0.9958 against a real QSRSoft Service report, 2026-08-11) so
  // current-day / recent windows populate before the Glimpse email lands.
  // derive/kind:'ratio' (dispatch #153) — a genuine numerator/denominator pair (confirmed live,
  // see comment above), so metricSumRatio can compute the true Σnum/Σden period rollup instead
  // of metricAvg's mean-of-daily. The derive.fn is also a same-shape fallback for a day with raw
  // DAR components but no precomputed source, mirroring tpph's existing pattern — srcs still win.
  // lifelenzDarDailyRows.avgDtServiceTime added 2026-11-18 (owner decision, practicality —
  // see the `gc` comment above). Unlike qsrActSummaryRows's oepe, this is NOT confirmed to
  // exclude parked/held time the way #183's definition does — LifeLenz exposes a plain
  // transaction-weighted daily average (lifelenz-dar-daily.js), not the raw dt_heldtime leg
  // needed to subtract it. May run slightly high on days with real parked cars; covered by
  // the same UI disclaimer, not a silent redefinition.
  // qsrMcpServiceTimeStatsRows.oepeNoPark added 2026-11-30 (QSRSoft Native MCP Server
  // panel-wiring pass) — live-diffed against daily_glimpse_daily for Nov 28-29 (53 matched
  // store-days): all_net_sales matched exactly, confirming MCP data is trustworthy for this
  // window; MCP's own field named plain `oepe` is the WITH-park value (matches Meridian's
  // separate oepeWithPark concept, not this chain) — `oepe_no_park` is the one that matches this
  // metric's no-park semantic. Ranked right after the DAR-derived qsrActSummaryRows source: same
  // sanctioned-cloud-pull confidence tier, and a real backstop for the window the credential-
  // login DAR pull is paused (see the QSRSoft Operator Security Notice section, CLAUDE.md) —
  // ahead of opsServiceRows/lifelenzDarDailyRows's rougher approximations. Completed-days-only
  // (no intraday equivalent), so it naturally yields to qsrActSummaryRows for today when that
  // pull is live. See memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md.
  oepe:      { mode: 'pos', direction: 'lower', srcs: [['glimpseRows', 'oepe'], ['qsrActSummaryRows', 'oepe'], ['qsrMcpServiceTimeStatsRows', 'oepeNoPark'], ['opsServiceRows', 'oepe'], ['lifelenzDarDailyRows', 'avgDtServiceTime'], ['opsRows', 'oepe'], ['darManualDailyRows', 'oepe']],
               derive: { inputs: ['oepeNumSec', 'dtTransCnt'], fn: (num, cnt) => (cnt > 0 ? num / cnt : null), kind: 'ratio' } },
  // KVS Time per GC (seconds) — manual Ops, then emailed Glimpse, then the cloud-fresh DAR
  // (= total MFY serve time ÷ total MFY trans, reconciled to the DAR report's KVS Time Per GC
  // column). The KVS stations are the MFY make-lines, so the DAR carries it without a new field.
  // derive/kind:'ratio' (dispatch #221) — same rationale as oepe/r2p just above; kvstNumSec/
  // kvstTransCnt are the confirmed real numerator/denominator legs (see the comment on those
  // chains above for the scaling decision). srcs still win — derive is the Sum/Sum basis plus
  // a same-shape fallback for a day with raw DAR components but no precomputed source.
  // lifelenzDarDailyRows.avgMfyServiceTime added 2026-11-18 (owner decision, practicality —
  // see the `gc` comment above).
  // qsrMcpServiceTimeStatsRows.kvsTimePerTran added 2026-11-30 (same MCP pass as oepe above) —
  // daily_glimpse_daily.kvst is always null (confirmed live for the Nov 28-29 diff window), so
  // this is a genuinely new capability for this chain, not a reconciliation — not yet live-
  // diffed against a second independent source the way oepe/all_net_sales were. Ranked right
  // after qsrActSummaryRows, same reasoning as oepe.
  kvst:      { mode: 'pos', direction: 'lower', srcs: [['glimpseRows', 'kvst'], ['opsServiceRows', 'kvst'], ['qsrActSummaryRows', 'kvst'], ['qsrMcpServiceTimeStatsRows', 'kvsTimePerTran'], ['lifelenzDarDailyRows', 'avgMfyServiceTime'], ['opsRows', 'kvst']],
               derive: { inputs: ['kvstNumSec', 'kvstTransCnt'], fn: (num, cnt) => (cnt > 0 ? num / cnt : null), kind: 'ratio' } },
  // KVS Healthy Usage (2nd-side) as a 0–1 fraction — manual Ops calls it `kvsu`, the emailed
  // Daily Glimpse calls it `kvsHealthy`, and the auto-pulled DAR derives it from healthy/unhealthy
  // order-health counts (cloud-fresh, so recent windows fill even when the Glimpse email lags/omits
  // KVS). Ordered Ops → Glimpse → DAR so a manual value still wins but auto always backstops.
  // #150/#178 item 6: mode:'pos' rejected a real 0% (a store legitimately never using the
  // 2nd-side KVS window) as "not found," so it fell through to the next source or resolved
  // to nothing — a genuine zero discarded as missing data. mode:'any' accepts it.
  // qsrMcpServiceTimeStatsRows.healthyUsePct added 2026-12-17 (QSRSoft re-wire 2/3): the sanctioned MCP pull's
  // Service Time Statistics `Healthy Use %` equals qsr_service_stats' healthy/(healthy+unhealthy) to 1% on
  // 176 of 176 store-days Nov 10-16 (service role, measured), and it is daily-current while opsServiceRows /
  // qsrActSummaryRows are frozen at 2026-11-17. Ahead of the manual opsRows fill, never ahead of the other autos.
  kvsHealthy: { mode: 'any', direction: 'higher', srcs: [['glimpseRows', 'kvsHealthy'], ['opsServiceRows', 'kvsHealthy'], ['qsrActSummaryRows', 'kvsHealthy'], ['qsrMcpServiceTimeStatsRows', 'healthyUsePct'], ['opsRows', 'kvsu']] },
  // Same fix — a genuine 0% DT park rate (no cars ever pulled forward) was being discarded as
  // missing under mode:'pos'.
  // qsrMcpServiceTimeStatsRows.dtPctPullForward added 2026-12-17 (re-wire 2/3): MCP's `DT % Pull Forward` equals
  // qsr_service_stats' dt_cars_held / dt_serve_trans (the opsServiceRows `park` leg) to 1% on 182 of 182
  // store-days Nov 10-16, and covers every store-day Dec 1-16 where the manual opsRows fill misses 25 of 432.
  // service-effective.js's layering already reads this field; the chain did not.
  park:      { mode: 'any', srcs: [['glimpseRows', 'parkedPct'], ['opsServiceRows', 'park'], ['qsrMcpServiceTimeStatsRows', 'dtPctPullForward'], ['opsRows', 'park']] },
  // R2P (Receipt to Print) — manual Ops Report first, else the cloud-fresh DAR-derived
  // R2P = (fc_untilserve − fc_untilclosedrawer) ÷ fc_trans_cnt (reconciled exactly to the
  // QSRSoft Daily Activity R2P column). The DAR fallback populates current-day One-Pager.
  // derive/kind:'ratio' (dispatch #153) — same rationale as oepe just above; r2pNumSec/
  // fcTransCnt are the confirmed real numerator/denominator legs.
  // lifelenzDarDailyRows.avgFcServiceTime added 2026-11-18 (owner decision, practicality —
  // see the `gc` comment above).
  // qsrMcpServiceTimeStatsRows.r2p added 2026-11-30 (same MCP pass as oepe/kvst above) — MCP's
  // own field is already named plainly `r2p`, no naming trap here. Ranked right after
  // qsrActSummaryRows, same reasoning as oepe.
  r2p:       { mode: 'pos', direction: 'lower', srcs: [['qsrActSummaryRows', 'r2p'], ['qsrMcpServiceTimeStatsRows', 'r2p'], ['lifelenzDarDailyRows', 'avgFcServiceTime'], ['opsRows', 'r2p'], ['darManualDailyRows', 'r2p']],
               derive: { inputs: ['r2pNumSec', 'fcTransCnt'], fn: (num, cnt) => (cnt > 0 ? num / cnt : null), kind: 'ratio' } },
  // Labor — PUNCHED Labor % for ALL locations (Notes 35 + 2026-08-03 correction). Glimpse FIRST,
  // then Controls, then manual Labor rows. Controls (ctrlRows.laborPct) was supposed to already
  // be punched, but parseCtrlData had a bug (fixed 2026-08-03) that preferred "Actual Labor %"
  // over "Punched Labor %" when a sheet had both columns — owner-verified via QSRSoft screenshot,
  // e.g. store 6178 read Actual 25.84% vs Punched 23.23% for the same period, a 2.6pp gap. The
  // parser fix only affects FUTURE uploads; rows already in ctrl_rows from before the fix are
  // permanently stuck holding the wrong (Actual-labeled) value until that period is re-uploaded.
  // Glimpse is independently confirmed genuinely punched and auto/cloud-fresh (no upload lag), so
  // ordering it first gets today's best available number without waiting on a re-upload, and
  // costs nothing once ctrlRows data is clean again (both sources should then agree).
  // laborDollarRaw — crew (punched, hourly) labor $ exactly as the labor-summary stream reports
  // it, with NO staleness guard — the guard (laborDollar, below) needs an unguarded raw value to
  // compare against, and actHrsGuard/crewHrsGuard both need a day-coverage anchor that doesn't
  // itself depend on the guard (see those entries' comments) — using the guarded `laborDollar`
  // for that would be circular (laborDollar → crewHrsGuard → laborDollar → …).
  // ctrlRows.crewLaborDollar added 2026-12-17: the Controls sheet's "Punched Labor $" column (= crew labor $), now parsed into
  // ctrl_rows.crew_labor_dollars -- the exact numerator for days after qsr_labor_summary froze (2026-11-17).
  laborDollarRaw: { mode: 'pos', srcs: [['opsLaborRows', 'laborDollar'], ['ctrlRows', 'crewLaborDollar']] },
  // actHrsGuard / crewHrsGuard — diagnostic-only legs feeding laborDollar's in-progress-day
  // staleness guard below. NEITHER can ever resolve to null: metricDaily's derive resolution
  // requires EVERY declared input non-null before it even calls `fn` (`vals.every(v => v !=
  // null)`), so a guard leg that resolved null whenever its real source was simply absent (true
  // of most existing callers/tests, predating #327's crewHrs alias and of any day actHrs itself
  // can't resolve) would silently stop laborDollar's WHOLE derive from resolving — not just skip
  // the guard. Each has a fallback `derive` returning an "inactive" sentinel: 0 hours (never
  // exceeds the `actHrsGuard > 2` gate below) / Infinity hours (never reads as "less than half
  // of actHrs"). "Unknown" must never read as "stale."
  // The fallback's `inputs` is deliberately NOT empty, even though `fn` ignores it — in
  // metricSeriesWithSource (series/range mode, unlike the single-date metricDaily), a derive's
  // day coverage is driven by the UNION of its own inputs' resolved days (`days = new
  // Set(parts.flatMap(...))`); an empty `inputs` array makes that union empty too, so the
  // sentinel would never fire for ANY day in series mode even though metricDaily (which calls
  // `fn` once per requested date regardless) tolerates it fine. Piggybacking on 'sales'/
  // 'laborDollarRaw' — already-required legs wherever this guard matters — guarantees the
  // sentinel covers at least every day laborDollar's derive would otherwise attempt, with no
  // circular dependency (neither 'sales' nor 'laborDollarRaw' depends on either guard).
  actHrsGuard:  { mode: 'any', srcs: [['qsrActSummaryRows', 'actHrs'], ['ctrlRows', 'actHrs']],
                  derive: { inputs: ['sales'], fn: (_sales) => 0 } },
  crewHrsGuard: { mode: 'any', srcs: [['opsLaborRows', 'crewHrs']],
                  derive: { inputs: ['laborDollarRaw'], fn: (_laborDollarRaw) => Infinity } },
  // laborDollar — the guarded numerator laborPct's `kind:'ratio'` derive actually reads.
  // Derive-only (no `srcs` of its own — laborDollarRaw already covers the real read), so the
  // guard can VETO an already-present stale value, not just fill a gap a plain `srcs` chain
  // left empty. `rollupCapableMetricKeys()`'s contract requires exactly 2 inputs for any
  // `kind:'ratio'` metric (metricSumRatio destructures `[numKey, denKey] = derive.inputs`) —
  // laborPct itself must stay at exactly 2 ('laborDollar','sales'), so the extra guard legs
  // live HERE instead, one level down, where laborDollar's own derive carries no `kind:'ratio'`
  // tag and the 2-input contract doesn't apply.
  // See CLAUDE.md's 2026-11-09 Shift Scoreboard finding (laborPct's own comment below) for what
  // this guards against and the measured evidence.
  laborDollar: { mode: 'pos',
                 derive: { inputs: ['laborDollarRaw', 'actHrsGuard', 'crewHrsGuard'],
                           fn: (raw, actHrs, crewHrs) => (actHrs > 2 && crewHrs < actHrs * 0.5) ? null : raw } },
  // Labor % (#327) — closes the gap where the only 3 sources are emailed/manual (glimpseRows is
  // forward-only from 2026-07-01, ctrlRows/laborRows go stale the moment uploads stop), so a
  // window past the Glimpse floor with no manual upload resolved null district-wide (At A
  // Glance's "No labor data"), even though Labor Analytics' 4-week window (inside the Glimpse
  // floor) showed a real number. Derived = crew labor $ ÷ sales, where `sales` already resolves
  // DAR product_sales first (supabase.js's loadQsrActSummary, `sales: r.product_sales`) — NOT
  // net sales, which the fraction is NOT reconcilable against (see below). Both legs (numerator
  // AND denominator) were wrong in the initial approach and had to be corrected against real
  // data before this landed:
  //   - Numerator: gross_dollars (total labor incl. salaried managers) does NOT reconcile —
  //     only crew_labor_dollars (punched/hourly only) does, matching this chain's existing
  //     3 sources which are all the crew-only "Punched Labor %" (see loadOpsLaborSummary).
  //   - Denominator: net_sales_amt does NOT reconcile (systematic ~0.2-0.3pp low bias) —
  //     product_sales_amt does, for the ~90% of days that reconcile at all (see below).
  // MEASURED ACCURACY (2026-08-16, service-role, real metricSeries with glimpseRows/ctrlRows/
  // laborRows excluded so the comparison is genuinely against the derive path, not Glimpse
  // compared to itself — an earlier PR draft made exactly that mistake and reported a
  // tautological 192/192): 648 store-days, 27 stores, 2026-07-19 to 2026-08-11, crew_labor_dollars
  // ÷ DAR sales vs Daily Glimpse's real labor_pct. 582/648 (89.8%) match within 0.001. The other
  // 66 (10.2%) do NOT — mean signed diff +0.0050 (58 positive / 8 negative, i.e. the derivation
  // mostly runs HIGH), mean |diff| 0.0074, max 0.0276. Spread across 25 of 27 stores with no
  // store at 100% mismatch, so it is NOT a fixed per-store definitional gap (that would hit every
  // day for the affected store) — it is day-specific. One deep-dive (store 31357, 2026-07-19)
  // ruled out BOTH candidate denominators for that day: neither product_sales_amt nor
  // net_sales_amt implies Glimpse's 0.1876 from crew_labor_dollars=2270.67 — the NUMERATOR itself
  // disagrees with whatever Glimpse used, not just the sales denominator.
  // ✅ REFUTED 2026-08-27 (dispatch #164, CLAUDE.md #330): this comment used to carry an unverified
  // hypothesis that qsr_labor_summary's compType:'calendar' pull was on a DIFFERENT day boundary
  // than the sales denominator, explaining the mismatch. Measured false — compType:'calendar' on
  // labor-summary is 4am-business-day aligned (re-bucketed raw qsr_punch_times clock punches
  // against crew_labor_hours two ways: the 4am cut matched to 0.000 mean abs diff across 83
  // store-days / 5 stores; midnight never won a single store-day), i.e. the SAME boundary `sales`
  // already uses (DAR product_sales, compType:'trading', also business-day aligned). Both legs of
  // this derive are on the same boundary — a boundary mismatch is ruled out as the cause of the
  // 10.2% gap. Full measurement: memory/finding-comptype-calendar-labor-summary-2026-08-27.md. The
  // gap's real cause is still open — just not this.
  // Unit convention confirmed fraction (0-1), not percent (0.2428, not 22.47) —
  // glimpseRows.laborPct read directly off daily_glimpse_daily.labor_pct, and every render site
  // multiplies by 100 before display (labor-tools.js). A derive returning d/s*100 would have
  // shipped a number 100x too large.
  // ── In-progress-day staleness guard (2026-11-09, Shift Scoreboard Labor % finding) ─────────
  // Measured live (service-role, dt=2026-11-09, multiple stores, multiple pull cycles hours
  // apart): qsr_labor_summary's crew_labor_hours leg does NOT track an in-progress business day
  // in real time — it sat at the SAME tiny value (e.g. 2.92hrs) across >10 successive 15-min
  // pulls while the DAR's actual_punched_hours climbed to 163+ for the same (loc,dt), and a
  // freshly-pulled row (updated_at within the same hour) for a second store showed the identical
  // pattern (crew_labor_hours 1.71 vs DAR actHrs 50.18) — so this isn't a dead pull, it's QSRSoft's
  // own labor-summary report lagging real punches until some later posting/approval step, for
  // crew hours specifically (salaried_manager_hours on the same row did NOT show this lag).
  // Undetected, this derive divides today's full-day sales by a sliver of labor $, producing a
  // Labor % an order of magnitude too low (0.47% against a ~19.5% target) — worse than showing
  // nothing. The guard itself lives one level down, on `laborDollar` (see its own comment above)
  // rather than here, so this derive stays at the exactly-2-inputs shape every `kind:'ratio'`
  // metric is required to have — `laborDollar` resolving null (stale, vetoed) flows through this
  // derive's own `d > 0` check exactly like any other missing numerator.
  // lifelenzDarDailyRows.labourPercentageOfSales added 2026-11-18 (owner decision, practicality
  // — see the `gc` comment above). This one is an exact sales-weighted daily ratio, not an
  // approximation (lifelenz-dar-daily.js), and is already converted from LifeLenz's wire
  // percent to this app's fraction convention at the source.
  // ✅ OWNER-APPROVED PER-METRIC EXCEPTION, 2026-12-15 -- laborPct is SETTLED-FIRST: ctrlRows (the
  // Operations Report Controls sheet's "Punched Labor %", fed daily by the ops_report email-parse
  // HANDLER or uploaded by hand) now LEADS, ahead of the emailed Glimpse and the LifeLenz DAR. Same
  // ruling and same reasoning as cashOSPct/cashOSAmt below, and like them NOT a repeal of auto-first.
  // MEASURED against the owner's Operations Report exports (Nov 1-Dec 14): ctrl_rows matches the
  // report's Punched Labor % at 0.002 pt mean abs diff over 1,171 store-days (793 Nov + 378 Dec, zero
  // store-days more than 0.5 pt off) while Glimpse is 0.08 pt in Dec with 22 of 378 store-days over
  // 0.5 pt (Nov 62 of 810) -- the email is an early snapshot. Caveat as for cash: the code cannot
  // tell an auto-fed ctrlRows row from a stale manual upload, so if the ops_report handler stops,
  // this chain silently falls back to Glimpse/LifeLenz per day (still correct, just less settled).
  // Allowlisted in metric-source-order.test.js's SETTLED_FIRST_EXCEPTIONS with this evidence.
  laborPct:  { mode: 'pos', direction: 'lower', srcs: [['ctrlRows', 'laborPct'], ['glimpseRows', 'laborPct'], ['lifelenzDarDailyRows', 'labourPercentageOfSales'], ['laborRows', 'laborPct']],
               // numFromRate (2026-12-15, Performance Trends vs Operations Report): metricSumRatio's
               // numerator leg (laborDollar = qsr_labor_summary crew $) is a paused stream -- it is
               // frozen at 2026-11-17 and its Nov 17 row is a partial-day stub. Without this, a window
               // after the pause had NO day with both legs, metricRate fell back to metricAvg -- a flat
               // mean of store-day percentages (an average of averages): Dec 1-14 read 21.50% against
               // the Operations Report's Σ punched $ ÷ Σ product sales of 21.00%. With it, a day whose
               // $ numerator is absent contributes (that day's resolved precomputed laborPct) x (that
               // day's sales) -- the dollar amount that percentage stands for -- so the period is still
               // a true Σ$/Σsales (sales-weighted): 20.97%. A real $ numerator always wins its day.
               derive: { inputs: ['laborDollar', 'sales'], fn: (d, s) => (s > 0 && d > 0 ? d / s : null), kind: 'ratio', numFromRate: true } },
  // 2026-12-16: tpph's Sum/Sum denominator is CREW labor hours (tpphHrs), not actHrs. actHrs is punched hours INCLUDING salaried
  // managers (ctrl_rows 38609 Dec 1: act 204.85 = crew 185.85 + salaried 19), so a store with a salaried manager read 0.05-0.37 TPPH
  // low against the Operations Report, whose TPPH is GC / Crew Labor Hours (18 of 27 stores off, 0 after). Stored per-day tpph
  // (ctrl_rows.tpph) was already crew-based. tpphHrs = crew hours (the settled Operations Report's ctrlRows first: the paused qsr_labor_summary pull's
  // 2026-11-17 row is a 0.75-hour partial-day stub that inflated November's TPPH by 3.4%), then the pull, then actHrs for any day no crew-hours source covers.
  tpphHrs:   { mode: 'pos', srcs: [['ctrlRows', 'crewHrs'], ['opsLaborRows', 'crewHrs'], ['qsrActSummaryRows', 'actHrs'], ['lifelenzDarDailyRows', 'actualPunchHours'], ['ctrlRows', 'actHrs']] },
  tpph:      { mode: 'pos', direction: 'higher', srcs: [['qsrActSummaryRows', 'tpph'], ['ctrlRows', 'tpph'], ['laborRows', 'tpph']],
                    derive: { inputs: ['gc', 'tpphHrs'], fn: (gc, hrs) => (hrs > 0 && gc > 0 ? gc / hrs : null), kind: 'ratio' } },
  // TPPH = transactions ÷ actual hours. TRANSACTIONS AND GUEST COUNTS ARE THE SAME THING
  // here (owner-confirmed 2026-08-08) — the DAR calls it `transactions`, Glimpse and the
  // labor report call it `gc`, and metric-source resolves both under the `gc` key. Stated
  // explicitly because the two names invite the assumption that they differ.
  // The derivation is a FALLBACK: a precomputed tpph from any source wins. It exists for
  // days covered by Glimpse (guest counts) and Controls (hours) but not the DAR, which
  // previously produced nothing despite both halves being present.
  // OT Hours — manual Controls, then manual Labor, then the auto-pulled Operations Report
  // labor-summary stream (qsr_labor_summary → loadOpsLaborSummary, daily, already aliased to
  // otHrs) — closes the labor-tools.js Operations Group Stats gap (cleanup-backlog Class 2,
  // 2026-08-06): otHrs read raw ctrlRows/laborRows only, with no auto backstop, unlike
  // laborPct/tpph/oepe/cashOS in the same panel which already route through this resolver.
  otHrs:     { mode: 'any', direction: 'lower', srcs: [['opsLaborRows', 'otHrs'], ['ctrlRows', 'otHrs'], ['laborRows', 'otHrs']] },
  // OT Dollars — otHrs's dollar sibling, same auto source and same gap: opsLaborRows
  // already aliases over_time_total_dollars -> otDollar (supabase.js loadOpsLaborSummary),
  // it just had no chain yet (#270 phase 1, closing it alongside otHrs for SAGE's labor
  // summary rather than leaving one of the two OT columns manual-only).
  otDollar:  { mode: 'any', direction: 'lower', srcs: [['opsLaborRows', 'otDollar'], ['ctrlRows', 'otDollar'], ['laborRows', 'otDollar']] },
  // Crew Hours — was the one metric in labor-tools.js explicitly flagged as having "NO
  // metric-source.js entry anywhere (no auto source registered, opsLaborRows included)"
  // (dispatch #324's own comment there, at the time correct: no chain existed). Closed
  // 2026-09-13 -- opsLaborRows already carries the real crew_labor_hours figure: scripts/
  // qsrsoft-ops-pull.mjs's COLS_LABOR_SUM pulls it from QSRSoft's labor-summary endpoint
  // into the qsr_labor_summary metrics JSONB (snake_cased there, NOT the camelCase
  // 'crewLaborHours' the pull script's own column-name constant uses -- measured live
  // 2026-09-13 before trusting the constant's spelling, per "measure it, don't reason about
  // it": the JSONB key is genuinely `crew_labor_hours`). loadOpsLaborSummary now aliases it
  // to camelCase `crewHrs`, matching how every sibling chain off this same loader
  // (otHrs/otDollar/laborDollar) already reads a camelCase field, never a raw DB column name.
  // Same compType:'calendar' endpoint as otHrs/otDollar just above, independently validated
  // against raw punch times (0.000 mean abs diff, see the laborPct comment above /
  // memory/finding-comptype-calendar-labor-summary-2026-08-27.md) -- not a new, unvetted source.
  // NOTE: laborRows is deliberately absent from this chain -- its parser (src/parsers/index.js)
  // never actually emits a field named crewHrs (confirmed against EMITS.laborRows, generated
  // from real loader output by scripts/gen-loader-emits.mjs); the pre-fix manual read
  // (labor-tools.js's old `_avg(lRows,'crewHrs')`) was silently always null for that leg, not a
  // real source this chain is dropping.
  crewHrs:   { mode: 'pos', srcs: [['opsLaborRows', 'crewHrs'], ['ctrlRows', 'crewHrs']] },
  // Controls / loss-prevention — signed values (0 / negative are real).
  //
  // ── Numerator/denominator legs for the net-sales-weighted % metrics below (dispatch #77's
  // deferred item, resolved here) ─────────────────────────────────────────────────────────────
  // Net sales $ — the denominator loadOpsCashSheet's own inline math already divides
  // discount_amt/treds_before_amt/treds_after_amt/cash_over_or_short by (supabase.js). Exposed
  // as its own chain so a Sum/Sum rollup (metricSumRatio, below) can sum the SAME denominator the
  // precomputed %'s already use, instead of the general `sales` key — which resolves DAR product
  // sales, a DIFFERENT basis (see laborPct's own comment above on the crew_labor_dollars ÷
  // product_sales reconciliation gap this exact confusion already cost real debugging time on).
  // opsCashRows-only: it is the sole stream that carries a true net-sales-$ column here; ctrlRows
  // (Controls Excel) has no equivalent field, so a day covered only by the manual upload cannot
  // supply this leg and Sum/Sum simply skips that day (metricSumRatio's per-day both-legs rule).
  netSalesAmt: { mode: 'pos', srcs: [['opsCashRows', 'netSalesAmt']] },
  // Discount $ — manual Controls (already a real field, parseCtrlData), then the auto-pulled
  // Operations Report cash-sheet (aliased above from discount_amt).
  discAmt:   { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'discAmt'], ['ctrlRows', 'discAmt']] },
  // Discount COUNT — closed 2026-09-13: discount_qty was already on the opsCashRows row (same
  // raw column discAmt's own $ figure sits beside), just never aliased to camelCase. 'any' since
  // a real 0-discount day is legitimate, same as every other count chain here.
  discCnt:   { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'discCnt'], ['ctrlRows', 'discCnt']] },
  // T-Red Before/After $ — opsCashRows (frozen 2026-11-17), then ctrlRows. CORRECTED 2026-12-17: the Operations Report Controls
  // sheet DOES carry "T-Red Before Amt" / "T-Red After Amt"; parseCtrlData did not read them. They land in ctrl_rows.t_red_*_amt now.
  tRedAAmt:  { mode: 'any', srcs: [['opsCashRows', 'tRedAAmt'], ['ctrlRows', 'tRedAAmt']] },
  tRedBAmt:  { mode: 'any', srcs: [['opsCashRows', 'tRedBAmt'], ['ctrlRows', 'tRedBAmt']] },
  // 2026-12-15 (Duet third-check card 2, memory/finding-cash-os-settled-vs-snapshot-2026-12-15.md):
  // ctrlRows (the Operations Report's Controls sheet -- the ops_report email-parse HANDLER's daily
  // feed, or the same file uploaded by hand) now LEADS this chain, and opsCashRows (the API pull,
  // paused since 2026-11-17) sits ahead of the two emailed snapshots. MEASURED against the owner's
  // own Operations Report exports (Nov 1-Dec 14, 1,183 store-days): ctrl_rows matched them on all
  // 1,183; cash_sheet_daily/daily_glimpse_daily (the emailed Cash Sheet / Daily Glimpse) were off by
  // more than $100 on 72/84 store-days -- and every one of those misses equals that store's own bank
  // deposit for the day (3708 on Nov 4: email -$3,571.88, Ops Report +$1.12, deposit $3,573). The
  // emailed reports are an early snapshot taken BEFORE the day's deposit is keyed into QSRSoft, so a
  // full day's deposit reads as a full day's cash short, and an email is forward-only so it is never
  // corrected afterwards. qsr_cash_sheet's own Nov 16/17 pause-transition partial days (28 rows) are
  // the same class of bad row, which is why ctrlRows outranks it too.
  cashOSPct: { mode: 'any', direction: 'lower', srcs: [['ctrlRows', 'cashOSPct'], ['opsCashRows', 'cashOSPct'], ['glimpseRows', 'cashOSPct'], ['cashRows', 'cashOSPct']],
               // cashSalesBase (not netSalesAmt): metricSumRatio/metricRate sums these two legs across a
               // window, and netSalesAmt is opsCashRows-only -- paused since 2026-11-17 -- so the Cash
               // Controls cockpit's "6 weeks" rate was really Nov 3-17 only, including the Nov 17
               // partial day (31357: -$1,272 against $3,320 of sales = the card's -0.744%).
               derive: { inputs: ['cashOSAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },
  // Cash Over/Short $ (dollar, not %) — auto-first (dispatch #175): the auto-pulled Operations
  // Report cash-sheet leads, then emailed Glimpse/Cash Sheet (kept as a fallback for any (loc,
  // date) the ops-pull hasn't reached yet — correct since #172's fix), then manual Controls last.
  // Same ordering as cashOSPct above, for the same measured reason: settled Operations Report first,
  // then the API pull, then the two early-snapshot emails. (dispatch #175 put the API first because
  // email was backwards from the auto-first rule; that is still true of opsCashRows vs the emails --
  // what this adds is the settled Controls sheet ahead of both, since the API is paused.)
  cashOSAmt: { mode: 'any', direction: 'lower', srcs: [['ctrlRows', 'cashOSAmt'], ['opsCashRows', 'cashOSAmt'], ['glimpseRows', 'cashOS'], ['cashRows', 'cashOS']] },
  // Net sales $ for the cash O/S % denominator -- cash_os_pct is cash_os / all_net_sales (verified
  // exact on 5985/2026-12-13: -4030.37 / 21085.35 = -19.11%), so the window rate must divide by the
  // same quantity. opsCashRows.netSalesAmt matches cash_sheet_daily.all_net_sales on 428 of 432 days
  // where both exist, so the emailed all_net_sales is a sound fill for the post-pause days. Kept as
  // its OWN key (not widened onto netSalesAmt) so discPct/tRed* Sum/Sum math is not silently
  // extended onto days whose numerator has a different source.
  cashSalesBase: { mode: 'pos', srcs: [['opsCashRows', 'netSalesAmt'], ['cashRows', 'allNetSales'], ['glimpseRows', 'allNetSales'], ['opsSalesRows', 'allNetSales']] },
  // T-Reds Before/After % — manual Controls, then the cloud-fresh Operations Report cash-sheet
  // (treds $ ÷ net sales, same net-sales-weighted math as discPct). Closes #37 for T-Reds.
  tRedAPct:  { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'tRedAPct'], ['ctrlRows', 'tRedAPct']],
               derive: { inputs: ['tRedAAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },
  tRedBPct:  { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'tRedBPct'], ['ctrlRows', 'tRedBPct']],
               derive: { inputs: ['tRedBAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },
  // Drawer opens (count) — manual Controls, then the auto-pulled Operations Report cash-sheet.
  drawerOpens: { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'drawerOpens'], ['ctrlRows', 'drawerOpens']] },
  // Discount % — manual Controls, then the cloud-fresh Operations Report cash-sheet (discount $ ÷
  // net sales). Closes the stale-Controls discount gap without the manual upload (#37).
  discPct:   { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'discPct'], ['ctrlRows', 'discPct']],
               derive: { inputs: ['discAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },

  // ── Notes 57 Phase 1 (v4.845) ──────────────────────────────────────────────
  // The inventory (scripts/metric-inventory.mjs) found 29 metrics described in
  // signal-registry with NO resolution chain — resolving from one hard-coded source,
  // with no freshest-wins and no fallback. That is the population the recurring
  // "manual-only / blank tile" bugs came from (v4.808-v4.833).
  //
  // These 12 are the ones where an auto or emailed stream already emits the SAME field
  // name, so the chain is a pure addition — no loader change, no derivation. Every one
  // was previously pinned to a MANUAL upload (ctrlRows = Controls Excel, laborRows =
  // Labor Excel), meaning it went blank on any device that hadn't uploaded.
  //
  // Ordering follows the existing convention here: manual Controls/Labor first (the
  // authoritative uploaded report), then emailed, then auto-pulled.

  // Refunds — manual Controls, then the auto Operations Report cash-sheet, then the
  // emailed Cash Sheet. All three already emit these exact field names.
  cashRefAmt:     { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'cashRefAmt'], ['cashRows', 'cashRefAmt'], ['ctrlRows', 'cashRefAmt']] },
  cashRefCnt:     { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'cashRefCnt'], ['cashRows', 'cashRefCnt'], ['ctrlRows', 'cashRefCnt']] },
  cashlessRefAmt: { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'cashlessRefAmt'], ['cashRows', 'cashlessRefAmt'], ['ctrlRows', 'cashlessRefAmt']] },
  cashlessRefCnt: { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'cashlessRefCnt'], ['cashRows', 'cashlessRefCnt'], ['ctrlRows', 'cashlessRefCnt']] },

  // POS Over $ / count — auto-first (dispatch #175): the auto-pulled Operations Report
  // cash-sheet leads (loadOpsCashSheet now aliases overring_amt/overring_qty to camelCase),
  // then emailed Glimpse, then emailed Cash Sheet, then manual Controls last (parseCtrlData
  // does emit posOverAmt/posOverCnt, confirmed — kept as the final fallback).
  posOverAmt:     { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'posOverAmt'], ['glimpseRows', 'posOverAmt'], ['cashRows', 'posOverAmt'], ['ctrlRows', 'posOverAmt']] },
  // POS Over % — gap found while building the Cash Controls Cockpit tab: posOverAmt/posOverCnt
  // had chains, the % did not. Checked parseCtrlData directly (src/parsers/index.js:505) before
  // assuming a raw field existed — it emits only posOverCnt/posOverAmt per row; the "POS
  // Overring %" column (findCol, index.js:587) belongs to the TARGETS sheet parser
  // (-> tPosOverPct), not the daily Controls row. So this is derivation-only, like avgRate/spph/
  // primeCostPct: the same net-sales-weighted derive the other ratio metrics here use
  // (posOverAmt ÷ netSalesAmt), same shape as discPct/tRedAPct/tRedBPct above.
  // 2026-12-16: cashSalesBase, not netSalesAmt -- Daily Targets showed "No data for this period" for POS Over % on every store. netSalesAmt is
  // opsCashRows-only and that stream has been paused since 2026-11-17, while the numerator (posOverAmt) keeps arriving through ctrlRows / the
  // emailed sheets: a numerator with no denominator after the pause. Same fix, same reason, as cashOSPct.
  posOverPct:     { mode: 'any', direction: 'lower',
                    derive: { inputs: ['posOverAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },
  posOverCnt:     { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'posOverCnt'], ['glimpseRows', 'posOverCnt'], ['cashRows', 'posOverCnt'], ['ctrlRows', 'posOverCnt']] },

  // Promo $ / % — auto-first (dispatch #180): the auto-pulled Operations Report cash-sheet
  // leads, then emailed Glimpse (kept as a fallback for any (loc, date) the ops-pull hasn't
  // reached yet), then manual Controls last. Closes the last remaining item from #165's audit
  // (promoAmt/promoPct measured 97-98% field match, same fix shape as #175's cashOS/posOver).
  promoAmt:       { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'promoAmt'], ['glimpseRows', 'promoAmt'], ['ctrlRows', 'promoAmt']] },
  // promoPct is promo $ / net sales exactly (measured 2026-12-17 against live opsCash/glimpse/ctrl rows: 1,183 of 1,183 store-days
  // within the 4-decimal rounding of the stored %), so a window rate is the dollar-weighted Σpromo$/Σnet sales via metricSumRatio, never
  // a mean of daily percentages. cashSalesBase (not netSalesAmt) as the denominator for the same reason cashOSPct uses it: it keeps
  // reading after the paused opsCashRows stream stops. srcs still win per day; derive fills a day with the legs but no stored %.
  promoPct:       { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'promoPct'], ['glimpseRows', 'promoPct'], ['ctrlRows', 'promoPct']],
                    derive: { inputs: ['promoAmt', 'cashSalesBase'], fn: (a, s) => (s > 0 ? a / s : null), kind: 'ratio' } },
  // Promo COUNT — this comment used to say "deliberately NOT added: no auto/emailed stream
  // emits it, so a chain would be single-source theatre." That was WRONG, not stale-but-once-
  // true: promo_qty was in qsr_cash_sheet.metrics the whole time, sitting right beside
  // promo_amt above -- just never aliased to camelCase. Closed 2026-09-13, same fix as discCnt.
  promoCnt:       { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'promoCnt'], ['ctrlRows', 'promoCnt']] },

  // Digital % of sales (owner ask, 2026-12-12, GM Monthly Recap's "Digital % Trans (vs last
  // month)" line) — glimpseRows.digitalPctSales is the only source this value exists under
  // anywhere in the app today (daily_glimpse_daily.digital_pct_sales, loadGlimpse()); no other
  // auto/emailed stream carries a digital-mix percentage at all, and the recap's own note
  // already documents ds.digitalAppRows' pull as paused under the QSRSoft Operator Security
  // Notice, so that candidate source is deliberately NOT added here. 'any', not 'pos' — 0%
  // digital on a given day is a real reading at a store with no digital/kiosk/app channel
  // activity that day, not missing data.
  digitalPctSales: { mode: 'any', direction: 'higher', srcs: [['glimpseRows', 'digitalPctSales']] },

  // T-Red Before/After COUNTS — the % versions already had chains to opsCashRows since
  // #37; the counts beside them did not, so the same tile could show a fresh % next to a
  // stale count.
  tRedACnt:       { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'tRedACnt'], ['ctrlRows', 'tRedACnt']] },
  tRedBCnt:       { mode: 'any', direction: 'lower', srcs: [['opsCashRows', 'tRedBCnt'], ['ctrlRows', 'tRedBCnt']] },

  // Average check — emailed Glimpse / Cash Sheet / Sales Ledger, then manual Labor last.
  // 'pos' because a real avg check is never legitimately 0.
  // derive: sales ÷ gc — added for the Sum/Sum rollup (dispatch #77's numerator/denominator gap);
  // both inputs already resolve auto-first through their own chains (sales/gc lead with the
  // DAR, qsrActSummaryRows), so this is also a real, always-available fallback.
  // ⚠️ RESOLUTION PRIORITY IS NOT srcs' DECLARATION ORDER for this one metric (dispatch #182):
  // metricSeriesWithSource special-cases 'avgCheck' (see _avgCheckSeries) to try this derive
  // BEFORE laborRows specifically — laborRows is the only manual source in this chain, and the
  // shared `_derive` mechanism every other derive-using metric here uses is unconditionally
  // last-resort (runs only after ALL of srcs, laborRows included, has been checked), which
  // would leave a stale manual value ranked ahead of an always-fresh DAR-backed number for any
  // day laborRows happens to cover. That shared mechanism is untouched for every other metric.
  // 2026-12-16: avgCheck's derive numerator is ALL net sales (checkSalesBase), not `sales` (product sales). Glimpse/Cash Sheet
  // avgCheck -- this chain's own first sources -- and the Operations Report's Average Check are all All Net Sales / GC; the old
  // derive silently switched to Product Sales / GC once those emailed streams stopped, reading 2-4% low on all 27 stores compared.
  // checkSalesBase = cashSalesBase's all-net-sales legs, then the product-sales legs `sales` uses so a day with only DAR/manual
  // sales still resolves (understated by the product/all-net gap, exactly as before) instead of going blank.
  checkSalesBase: { mode: 'pos', srcs: [['opsCashRows', 'netSalesAmt'], ['cashRows', 'allNetSales'], ['glimpseRows', 'allNetSales'], ['opsSalesRows', 'allNetSales'], ['qsrActSummaryRows', 'allNetSales'], ['qsrActSummaryRows', 'sales'], ['lifelenzDarDailyRows', 'netSales'], ['laborRows', 'sales'], ['darManualDailyRows', 'sales']] },
  avgCheck:       { mode: 'pos', direction: 'higher', srcs: [['glimpseRows', 'avgCheck'], ['cashRows', 'avgCheck'], ['salesLedgerRows', 'avgCheck'], ['laborRows', 'avgCheck'], ['darManualDailyRows', 'check']],
                    derive: { inputs: ['checkSalesBase', 'gc'], fn: (s, g) => (g > 0 ? s / g : null), kind: 'ratio' } },

  // DT mix % of sales — manual Labor, then the emailed Sales Ledger (same field name), then
  // derived from the auto-pulled qsr_sales_mix (dispatch #165 — this chain had NO auto/API
  // fallback at all: salesLedgerRows was the sole non-manual source despite the emailed
  // stream's measured coverage gaps (e.g. #347: sales_ledger_daily held zero rows for a window
  // qsr_sales_mix fully covered). opsSalesMixRows.dtSalesAmt/netSalesAmt reconcile EXACTLY
  // against salesLedgerRows' own dtSales/allNetSales (see loadOpsSalesMix's comment) — same
  // report, two pull paths — so this derive is a like-for-like fallback, not an approximation.
  dtMixPct:       { mode: 'pos', srcs: [['salesLedgerRows', 'dtPctTotal'], ['laborRows', 'dtPctTotal']],
                    derive: { inputs: ['dtSalesAmt', 'mixNetSalesAmt'], fn: (dt, tot) => (tot > 0 ? dt / tot : null), kind: 'ratio' } },
  // Legs for dtMixPct's derive — opsSalesMixRows only (no other stream carries a drive-thru $
  // leg independent of dtMixPct's own precomputed sources above).
  dtSalesAmt:     { mode: 'pos', srcs: [['opsSalesMixRows', 'dtSalesAmt']] },
  mixNetSalesAmt: { mode: 'pos', srcs: [['opsSalesMixRows', 'netSalesAmt']] },

  // Breakfast/MOP/Kiosk/Delivery mix % of sales — same shape as dtMixPct (manual Labor upload,
  // then the emailed Sales Ledger), but WITHOUT dtMixPct's third-level opsSalesMixRows derive:
  // qsr_sales_mix only carries a drive-thru $ leg (net_sales_dthru_amt), no breakfast/MOP/kiosk/
  // delivery $ columns, so salesLedgerRows is the only non-manual source for these four.
  // mode:'any' (not 'pos', unlike dtMixPct) — per the kvsHealthy/park precedent just above, a
  // store that genuinely never runs kiosk/MOP/delivery has a real, legitimate 0%, and 'pos'
  // would discard that as "not found" and fall through to nothing.
  bfMixPct:    { mode: 'any', srcs: [['salesLedgerRows', 'bfPctTotal'],    ['laborRows', 'bfPctTotal']] },
  mopMixPct:   { mode: 'any', srcs: [['salesLedgerRows', 'mopPctTotal'],   ['laborRows', 'mopPctTotal']] },
  kioskMixPct: { mode: 'any', srcs: [['salesLedgerRows', 'kioskPctTotal'], ['laborRows', 'kioskPctTotal']] },
  delivMixPct: { mode: 'any', srcs: [['salesLedgerRows', 'delivPctTotal'], ['laborRows', 'delivPctTotal']] },

  // Actual punched hours — manual Controls, then the auto DAR rollup. Added 2026-08-08:
  // an audit of compute6wk found 14 of its 28 fields had no chain, and this was the ONLY
  // one with a real auto source sitting unused (qsr_daily_activity_rollup carries
  // actual_punched_hours, already loaded by loadQsrActSummary as `actHrs`).
  // ctrlRows.actHrs (supabase.js maps act_hrs) then the auto DAR rollup
  // (actual_punched_hours). laborRows is NOT in this chain — its loader emits only
  // loc/date/sales/laborPct/tpph/otHrs/otDollar, and the chain test caught that.
  // lifelenzDarDailyRows.actualPunchHours added 2026-11-18 (owner decision, practicality — see
  // metric-source.js's `gc` comment above). Also feeds `tpph`'s derive (gc ÷ actHrs) below once
  // both legs resolve from LifeLenz, without needing LifeLenz's own transactions_per_punch_hour
  // field directly.
  actHrs:         { mode: 'pos', srcs: [['qsrActSummaryRows', 'actHrs'], ['lifelenzDarDailyRows', 'actualPunchHours'], ['ctrlRows', 'actHrs']] },

  // Actual vs needed hours — a SIGNED HOUR DIFFERENCE (actual − needed), not a percent.
  // mode:'any' is load-bearing: 'pos' would discard every NEGATIVE reading, i.e. exactly
  // the understaffed store-days worth seeing, and 0 (dead on target) is legitimate too.
  // Owner corrected an earlier assessment that this was manual-only — it is carried by
  // the Controls upload AND derivable from the DAR, which has both hour columns.
  actVsNeed:      { mode: 'any', srcs: [['qsrActSummaryRows', 'actVsNeed'], ['ctrlRows', 'actVsNeed']] },

  // ── FOB auto-pull $ amounts (dispatch #64) ──────────────────────────────────
  // qsr_fob (auto-pulled, see loadQsrFob in supabase.js) carries DOLLAR amounts, not the
  // %'s Visit Readiness and the manual FOB Excel upload actually score against. These are
  // the $ legs a %-deriving metric below divides by sales — analytics.js's own cloudFobRows
  // does the identical division for At A Glance/FOB Report, not invented here.
  // mode:'any': a real $0 comp/raw-waste day is legitimate (no waste at all), and
  // statVarianceAmt is signed — 'pos' would silently discard both as "not found," the
  // exact zero-discarding bug class #150/#178 already fixed for park/kvsHealthy.
  compWasteAmt:    { mode: 'any', srcs: [['qsrFobRows', 'compWasteAmt']] },
  rawWasteAmt:     { mode: 'any', srcs: [['qsrFobRows', 'rawWasteAmt']] },
  statVarianceAmt: { mode: 'any', srcs: [['qsrFobRows', 'statVarianceAmt']] },
  prodSalesAmt:    { mode: 'pos', srcs: [['qsrFobRows', 'prodSalesAmt']] },
  // The remaining 3 of the 6 components fobSnapshotByStore (eom-inventory.js) and
  // computeFOBMetrics (analytics.js's FOB_COMP) already sum into overall FOB $ — added
  // for dispatch #104's overall FOB % rankable metric, same qsrFobRows field names
  // loadQsrFob already aliases (src/lib/supabase.js), same mode:'any' as their 3 siblings
  // above (a real $0 condiment/meal day is legitimate, and none of these three are ever
  // negative in the source report, but 'any' costs nothing and matches the sibling pattern).
  condimentsAmt:   { mode: 'any', srcs: [['qsrFobRows', 'condimentsAmt']] },
  empMgrMealsAmt:  { mode: 'any', srcs: [['qsrFobRows', 'empMgrMealsAmt']] },
  unexplainedAmt:  { mode: 'any', srcs: [['qsrFobRows', 'unexplainedAmt']] },

  // Paper Cost % (daily-review.js's own FOB crosswalk flagged this as the one genuine
  // actual-value gap: DEFAULT_TARGETS carries tPaperCost but no metric-source.js key ever
  // read the real pLPaperPct/pl_paper_pct data that was already flowing from the manual FOB
  // Excel (fobRows), and qsr_fob's own P&L paper roll-forward (pnlPaperCost*) had no
  // metric-source chain either — both exist, neither was wired). The 6 pnlPaperCost* fields
  // are a physical-count roll-forward (Begin+Purchases+Adjustments+Transfers-Promotions-End),
  // same shape eom-inventory.js's pLPaperCostFromRow already computes for the EOM panel, not
  // invented here — they only populate on an actual count day, same as the manual upload, so
  // metricDaily's "every input non-null" derive gate is the correct behaviour, not a bug: the
  // auto fallback simply can't fire on a day the roll-forward wasn't captured, exactly like
  // the manual Excel it's standing in for.
  pnlPaperCostBegin:      { mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostBegin']] },
  pnlPaperCostPurchases:  { mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostPurchases']] },
  pnlPaperCostAdjustments:{ mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostAdjustments']] },
  pnlPaperCostTransfers:  { mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostTransfers']] },
  pnlPaperCostPromotions: { mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostPromotions']] },
  pnlPaperCostEnd:        { mode: 'any', srcs: [['qsrFobRows', 'pnlPaperCostEnd']] },
  paperCostAmt: { mode: 'any',
                  derive: { inputs: ['pnlPaperCostBegin', 'pnlPaperCostPurchases', 'pnlPaperCostAdjustments',
                                      'pnlPaperCostTransfers', 'pnlPaperCostPromotions', 'pnlPaperCostEnd'],
                            fn: (begin, purch, adj, trans, promo, end) => begin + purch + adj + trans - promo - end } },

  // FOB waste/variance %'s — the manual FOB Excel's own precomputed % stays the first
  // source (unchanged behaviour), with the qsr_fob-derived % (amount ÷ sales, above) as
  // the fallback for any day the manual upload doesn't cover. This closes the "auto not
  // reachable AT ALL" gap dispatch #64 exists to fix. It does not yet force the derived
  // value to outrank a manual one on a day BOTH exist for (srcs is always checked before
  // derive here) — a smaller, secondary imperfection than the one being closed; flagged
  // rather than silently accepted as correct.
  compWaste: { mode: 'any', direction: 'lower', srcs: [['fobRows', 'compWaste']],
               derive: { inputs: ['compWasteAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  rawWaste:  { mode: 'any', direction: 'lower', srcs: [['fobRows', 'rawWaste']],
               derive: { inputs: ['rawWasteAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  statVar:   { mode: 'any', direction: 'lower', srcs: [['fobRows', 'statVar']],
               derive: { inputs: ['statVarianceAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  // Paper Cost % — same manual-first/auto-fallback shape as its 3 siblings just above.
  // fobRows.pLPaperPct is the manual FOB Excel's own precomputed %; paperCostAmt (above) is
  // the qsr_fob roll-forward fallback.
  paperCost: { mode: 'any', direction: 'lower', srcs: [['fobRows', 'pLPaperPct']],
               derive: { inputs: ['paperCostAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  // The 3 remaining FOB sub-item %'s named as a follow-on by dispatch #229's own
  // AUTO_FIRST_KEY_MAP comment ("have NO matching METRIC_SOURCES chain today") — closed
  // 2026-09-13. Same pattern as their 3 siblings just above: the manual Excel's own
  // precomputed % stays the first source, the qsr_fob $ leg (already live since dispatch
  // #64, condimentsAmt/empMgrMealsAmt/unexplainedAmt above) is the auto/emailed fallback.
  condiment:   { mode: 'any', direction: 'lower', srcs: [['fobRows', 'condiment']],
                 derive: { inputs: ['condimentsAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  empMeal:     { mode: 'any', direction: 'lower', srcs: [['fobRows', 'empMeal']],
                 derive: { inputs: ['empMgrMealsAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
  unexplained: { mode: 'any', direction: 'lower', srcs: [['fobRows', 'unexplained']],
                 derive: { inputs: ['unexplainedAmt', 'prodSalesAmt'], fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },

  // ── Overall FOB % (dispatch #104) ───────────────────────────────────────────
  // "Food Over Base" — sum of the SIX controllable components ÷ sales, the same definition
  // fobSnapshotByStore's `fob`/`fobPct` (eom-inventory.js) and analytics.js's FOB_COMP-driven
  // computeFOBMetrics both already use (comp+raw+cond+emp+statv+unex)/sales — built on
  // dispatch #102's now-merged latest-snapshot fix to that qsr_fob aggregation, not the
  // ~24x-inflated raw-sum one it replaced (see computeFOBMetrics's own "Dispatch #102" comment).
  //
  // Not itself `kind:'ratio'` — it's a pure 6-way SUM (a numerator leg), not a division — so it
  // is deliberately absent from rollupCapableMetricKeys(). fobPct below is the ratio, with this
  // as its numerator input, mirroring how compWaste/rawWaste/statVar are built from their own
  // single-component Amt legs just above.
  fobTotalAmt: { mode: 'any', derive: {
    inputs: ['compWasteAmt', 'rawWasteAmt', 'condimentsAmt', 'empMgrMealsAmt', 'statVarianceAmt', 'unexplainedAmt'],
    fn: (comp, raw, cond, emp, statv, unex) => comp + raw + cond + emp + statv + unex,
  } },
  // direction:'lower' — FOB is a cost metric, lower is better, matching every sibling component
  // above (compWaste/rawWaste/statVar) and FOB_COMP's own `lower:true` for this exact metric.
  fobPct: { mode: 'any', direction: 'lower', derive: { inputs: ['fobTotalAmt', 'prodSalesAmt'],
            fn: (f, s) => (s > 0 ? f / s : null), kind: 'ratio' } },
};

// ── Deliberately manual-only ────────────────────────────────────────────────
// These metrics have NO auto or emailed stream that carries them — verified 2026-08-08
// against the live column lists of daily_glimpse_daily, cash_sheet_daily,
// sales_ledger_daily and qsr_daily_activity_rollup. They are listed explicitly so their
// absence from METRIC_SOURCES reads as a decision rather than an oversight, and so that
// anyone auditing coverage can tell "no chain yet" from "no source exists".
//
// Adding a chain for these requires a NEW upstream feed, not a code change. If one of
// these ever appears in an auto stream, move it into METRIC_SOURCES above.
//
// ⚠️ Consequence worth knowing: anything computed from these is manual-upload-only, so it
// goes stale the moment uploads stop and is blank on a device that never uploaded. The
// Controls scorecard renders '—' for them rather than 0 since v4.888.
// ── LifeLenz schedule chains (2026-08-08) ───────────────────────────────────
// The owner pushed back on these being "manual-only" and was right: LifeLenz carries the
// hours. ds.schedRows (lifelenz_schedule, 14,632 rows) has them, and coverage on COMPLETED
// days was measured before wiring — future-dated rows are mostly null because the schedule
// is not built yet, which would have looked like a dead source if sampled naively.
//
//   need_floor    400/400 rows populated
//   sch_vlh       400/400
//   sch_fix_hrs   391/400
//   need_vlh      346/400
//   sch_floor     324/400
//
// mode:'pos' throughout — an hours figure of 0 means "not scheduled/needed", which is
// genuinely absent rather than a reading worth averaging.
Object.assign(METRIC_SOURCES, {
  // ⚠️ laborRows is NOT a source for these. The chain test rejected it, and checking why
  // turned up a real gap: the labor_rows TABLE has no floor/variable/contract columns at
  // all (loc, report_date, sales, labor_pct, tpph, ot_hrs, ot_dollar, ids only). The MBI
  // parser produces these fields, but they are NEVER PERSISTED — so they existed only in
  // the browser session that did the upload and were 0 on every reload. LifeLenz is
  // therefore not a fallback here, it is the ONLY durable source.
  floorMgmtNeeded:  { mode: 'pos', srcs: [['schedRows', 'needFloor']] },
  floorHrsSched:    { mode: 'pos', srcs: [['schedRows', 'schFloor']] },
  variableNeeded:   { mode: 'pos', srcs: [['schedRows', 'needVLH']] },
  // Fixed contract hours = LifeLenz "fix guide hrs" (owner-confirmed 2026-08-08).
  // sch_fix_hrs is a DIFFERENT thing — how many fixed hours were actually scheduled.
  // ⚠️ Sparse: fix_guide_hrs was populated on only 33 of 400 completed-day rows sampled,
  // so expect gaps. That is a source-coverage fact, not a wiring fault.
  fixedContractHrs: { mode: 'pos', srcs: [['schedRows', 'fixGuideHrs']] },

  // Total scheduled hours — variable + fixed + floor, summed in the loader.
  schedHrs:         { mode: 'pos', srcs: [['schedRows', 'schedTotHrs']] },

  // Salaried manager hours — was unchained on the Ops scorecard too.
  salaryMgrHrs:     { mode: 'pos', srcs: [['schedRows', 'salMgrHrs'],       ['ctrlRows', 'salaryMgrHrs']] },
});

// ── Derived metrics ─────────────────────────────────────────────────────────
// Computed per day from other resolvable metrics rather than read from a field. Each
// input resolves auto-first through its own chain, so these inherit the full fallback
// depth of their parts.
// ⚠️ ROLLUP CAVEAT for these ratios. metricAvg returns the MEAN OF DAILY VALUES, which is
// its documented contract for rate metrics. For a ratio like SPPH the dollar-weighted
// Σsales ÷ Σhours is arguably the more correct district figure — measured on store 5985
// for 2026-08: mean-of-daily $70.18/hr vs Σ/Σ $67.04/hr, a $3.14 gap. Per-day derivation
// is still strictly better than the manual precomputed column, but a consumer that needs
// a true weighted rollup should sum the parts itself rather than call metricAvg.
//
// RESOLVED (dispatch #77, 2026-08-24) — this was the numerator/denominator gap
// notes-57-metric-registry-plan §4 describes and #580/#77 deferred with owner approval
// 2026-08-23. `derive: {..., kind:'ratio'}` marks exactly the divisions among this file's
// derived metrics (not every 2-input derive — a product or a difference is not a ratio, see
// metricSumRatio's own comment), and `metricSumRatio(ds, locs, range, key)` computes the true
// Σnumerator/Σdenominator for any of them. `rankableMetricKeys()`'s Top/Bottom Performers
// panel now uses it for all 10 of its ratio metrics (engine/top-bottom-performers.js).
// Migrating every OTHER metricAvg call site in the app to prefer it is explicitly NOT part of
// this dispatch — real work, one call site at a time, tracked separately.
export const DERIVED_METRICS = {
  // Opportunity cost $ = the hours gap vs NEEDED, priced at the labour rate
  // (owner-confirmed: "actual hours +/- needed hours x average rate of pay").
  // actVsNeed is already the signed hour difference, so this is one multiply.
  // Signed on purpose: overstaffed is positive cost, understaffed negative — mode 'any'.
  oppCostDollar: { mode: 'any', derive: { inputs: ['actVsNeed', 'avgRate'],
                   fn: (gap, rate) => (rate > 0 ? gap * rate : null) } },

  // Opportunity cost as a share of sales, so it compares across stores of different size.
  // ⚠️ THE DENOMINATOR IS AN ASSUMPTION — the owner specified the dollar formula but not
  // this one. Sales is the natural basis and matches how every other pct metric here
  // works, but confirm before relying on it.
  oppCostPct:    { mode: 'any', derive: { inputs: ['oppCostDollar', 'sales'],
                   fn: (dollars, sales) => (sales > 0 ? dollars / sales : null) } },

  // ── NEW (owner's idea, 2026-08-08) ──────────────────────────────────────────
  // Act-vs-Sched Opportunity: (actual hours ± SCHEDULED hours) × average rate.
  // The existing opportunity cost measures actual against what was NEEDED. This measures
  // actual against what was PLANNED, which is the number a manager can act on: the hope is
  // that they move the schedule — up or down — toward needed, based on what actually got
  // used. Signed, so over- and under-scheduling are distinguishable.
  actVsSched:     { mode: 'any', derive: { inputs: ['actHrs', 'schedHrs'],
                    fn: (act, sched) => (act > 0 && sched > 0 ? act - sched : null) } },
  actVsSchedOpp:  { mode: 'any', derive: { inputs: ['actVsSched', 'avgRate'],
                    fn: (gap, rate) => (rate > 0 ? gap * rate : null) } },

  // Sales per person-hour. No stream carries it; sales and actual hours both resolve, and
  // actHrs now chains to the DAR (v4.889), so this is available wherever the DAR is.
  // kind:'ratio' (dispatch #77) — this is the exact pair the ROLLUP CAVEAT comment above
  // measured the mean-of-daily-vs-Sum/Sum gap on ($70.18/hr vs $67.04/hr, store 5985, 2026-08);
  // metricSumRatio now closes it. oppCostPct just above is deliberately NOT marked — its own
  // comment flags the sales denominator as an unconfirmed assumption, and this fix should not
  // extend trust to a formula that hasn't been.
  spph:    { mode: 'pos', direction: 'higher', derive: { inputs: ['sales', 'actHrs'],
             fn: (sales, hrs) => (hrs > 0 ? sales / hrs : null), kind: 'ratio' } },

  // Average labour rate $/hr = labour dollars ÷ actual hours, and labour dollars =
  // laborPct × sales. NOT avg_check, which is $/transaction — a different metric that an
  // earlier name-match wrongly proposed as a source.
  avgRate: { mode: 'pos', derive: { inputs: ['laborPct', 'sales', 'actHrs'],
             fn: (pct, sales, hrs) => (hrs > 0 && pct > 0 ? (pct * sales) / hrs : null) } },

  // primeCostPct (task #86) = Labor % + FOB % -- combining the two largest controllable cost/
  // loss levers into one number. direction:'lower', matching both components. Deliberately NOT
  // kind:'ratio' -- it's a SUM of two already-resolved ratios (laborPct, fobPct), not its own
  // numerator/denominator pair, so metricSumRatio has nothing separate to sum for it; mean-of-
  // daily (metricAvg) is the correct rollup here, same treatment as oppCostPct/avgRate above.
  // mode:'pos' since a real reading is always > 0 (laborPct alone already requires > 0).
  // ⚠️ RELABELED 2026-11-13 (owner-reported, memory/finding-prime-cost-rename-2026-11-13.md) --
  // every USER-FACING occurrence of "Prime Cost %" is now "Labor + FOB %". This key's own `fn`
  // and `inputs` are unchanged; only display labels moved. The rename exists because fobPct
  // here is a WASTE/VARIANCE measure (comp+raw waste, condiments, emp meals, stat variance,
  // unexplained -- see fobTotalAmt above), not full food-cost/COGS, so this was never true
  // industry "Prime Cost" (Labor % + COGS %, typically 55-65% combined for QSR) -- this app's
  // data model has no COGS%/total-food-cost figure to compute that with. The old name implied
  // coverage this number doesn't have; "Labor + FOB %" says exactly what's summed and nothing
  // more.
  primeCostPct: { mode: 'pos', direction: 'lower', derive: { inputs: ['laborPct', 'fobPct'],
                  fn: (labor, fob) => labor + fob } },
};
Object.assign(METRIC_SOURCES, DERIVED_METRICS);

// ── Meals & manual refunds (Notes 60, owner-confirmed 2026-08-08) ───────────
// The owner corrected these off the manual-only list: employee and manager meals are in
// the Daily Glimpse (manager meals labelled "Manager Discount Amt"), and manual refunds
// are on the Register Audit. Glimpse is EMAILED/auto so it leads the manual Controls
// upload; auditRows sits last as deeper history — it is a manual upload with no pull
// script (newest row 2026-06-30 when checked), so it adds fallback depth, not freshness.
//
// ⚠️ The Glimpse leg only starts producing values once daily_glimpse_daily has the two new
// columns AND a report has been parsed since — see supabase/schema-glimpse-meals.sql.
// Until then this chain resolves from Controls/Audit exactly as before, so wiring it early
// is safe.
//
// 🔴 CASHIER-ONLY + SUMMED-ACROSS-EMPLOYEES on the auditRows leg of empMealAmt/mgrMealAmt/
// mgrMealCnt (dispatch #183, memory/finding-audit-rows-registertype-duplication-2026-08-28.md).
// Two compounding bugs, both fixed by this leg's [src, field, filter, 'sum'] tuple:
//
// 1) Register-type duplication. Dispatch #59 gave audit_rows one row per (loc,date,emp,
//    register_type) — Cashier/Manager/Preparer, three separate API calls concatenated — on the
//    audited assumption that every field genuinely differs by register, matching the existing
//    "sum across types" design (register-audit.js's analyzeRegisterAudit). That holds for
//    drawer-specific fields (drawerSales/drawerGC: measured genuinely different per type, e.g.
//    one employee's Manager-call sales ≠ their Preparer-call sales the same day) — but NOT for
//    meal $ fields. Live-measured (#181/#183): the Manager-type and Preparer-type API calls
//    return IDENTICAL emp_meal_disc/mgr_meal_amt/mgr_meal_cnt values to each other for every
//    store sampled (redistributed across different employee names within the day) — a QSRSoft
//    report-shape quirk, not real incremental register activity. `_auditCashierOnly` below
//    drops the Manager/Preparer legs.
// 2) Per-employee grain treated as one row. auditRows is one row per EMPLOYEE (multiple cashier
//    rows on any real day) — every other source in this chain (glimpseRows/ctrlRows) is one row
//    per (loc,date). Before this fix, metricDaily/metricSeriesWithSource's "first row with a
//    value wins" resolution (correct for every store-day-grain source) silently returned ONE
//    arbitrary employee's meal $ as if it were the whole store's daily total — whichever
//    employee's row happened to sort first, since loadAuditRows only orders by date. The 'sum'
//    aggregation mode sums the field across every employee's Cashier-type row for the day.
//
// Fixed TOGETHER: Cashier-only alone regressed the per-day match rate (24%/10% — a single
// employee's Cashier row is a worse proxy for the store total than the old three-type blend was
// by coincidence); summed-cashier-only is what actually reconstructs the store-day total, and
// that is what was verified: 98.0% empMealAmt / 97.8% mgrMealAmt same-day match against
// qsr_cash_sheet over 2026-08-01..08-24, all 27 stores (647 store-days) — up from #181's
// 71.3%/67.5%, well clear of the dispatch's ~90% bar. 26/27 stores land at ≥90%; only loc 10422
// (66.7%) lags, not chased further here. NOT re-verified or fixed here: the same Manager==
// Preparer duplication was also measured on posOverAmt (register-audit.js's own summed total),
// a real, separate, unresolved lead for a future dispatch — see the finding doc's "not fixed
// here" section before assuming register-audit.js's other summed fields are safe.
const _auditCashierOnly = r => (r.registerType || 'cashier') === 'cashier';
Object.assign(METRIC_SOURCES, {
  empMealAmt:   { mode: 'pos', srcs: [['glimpseRows', 'empMealAmt'], ['ctrlRows', 'empMealAmt'], ['auditRows', 'empMealDisc', _auditCashierOnly, 'sum']] },
  mgrMealAmt:   { mode: 'pos', srcs: [['glimpseRows', 'mgrMealAmt'], ['ctrlRows', 'mgrMealAmt'], ['auditRows', 'mgrMealAmt', _auditCashierOnly, 'sum']] },
  manualRefAmt: { mode: 'pos', direction: 'lower', srcs: [['ctrlRows', 'manualRefAmt'], ['auditRows', 'manualRefAmt']] },
  // Deposit $ — ctrl_rows carries it with 41,287 non-zero rows. It was on the manual-only
  // list purely because I checked the EMAILED streams and never checked whether the
  // Controls loader emitted it. Single-source for now: no auto stream carries deposits,
  // so this is fallback depth of one until a cash-sheet pull adds it.
  depositAmt:   { mode: 'pos', srcs: [['ctrlRows', 'depositAmt']] },
  // Meal COUNTS beside the amounts. auditRows carries a manager count; there is no
  // employee-count equivalent there (emp_meal_ch is a charge, not a count), so that one
  // is Glimpse-only until another source appears.
  empMealCnt:   { mode: 'pos', srcs: [['glimpseRows', 'empMealCnt']] },
  mgrMealCnt:   { mode: 'pos', srcs: [['glimpseRows', 'mgrMealCnt'], ['auditRows', 'mgrMealCnt', _auditCashierOnly, 'sum']] },
});

// ── Meal Discount % — cash-controls/food-cost crossover (owner ask, 2026-12-10) ─────────────
// Owner, unprompted: "we have to link cash controls to food cost and report that... meal-discount
// % as a real crossover metric worth surfacing in the EOM/FOB report family... comp meals are
// real dollars leaving the food-cost bucket." There is no field literally named "meal discount %"
// anywhere in the registry, BUT a field named exactly `mealDiscAmt` already exists one layer
// down and had never been wired in: src/lib/supabase.js's loadOpsCashSheet (qsr_cash_sheet, the
// auto QSRSoft ops-pull `opsCashRows` -- an API pull, not even emailed, per the "API over email"
// standing rule) already computes `mealDiscAmt: (emp_meal_discount_amt||0) + (mgr_meal_discount_amt||0)`
// -- sitting unused, zero METRIC_SOURCES chains referencing it, until now. Wired as the PRIMARY
// source here, ordered ahead of the glimpseRows/ctrlRows/auditRows-fed empMealAmt/mgrMealAmt
// split (just above) as a derive fallback for any date opsCashRows doesn't cover -- the SAME
// opsCashRows-leads-glimpseRows-leads-ctrlRows freshness ranking every sibling Controls $ field
// in this file already uses (discAmt/cashOSAmt/promoAmt/tRedAAmt, all opsCashRows-first), not a
// new one invented for this metric.
// mode:'any' (not empMealAmt/mgrMealAmt's 'pos' just above) -- a genuine $0 meal-discount day is
// a real reading on opsCashRows (every qsr_cash_sheet row resolves the sum, defaulting a null
// column to 0 rather than being absent), matching every other opsCashRows-primary $ field's mode
// in this section (discAmt/cashOSAmt/promoAmt are all 'any').
// This is the SAME real-world quantity as the FOB report's own 'empMeal' %/empMgrMealsAmt
// (fobRows/qsr_fob, food-cost side, earlier in this file) measured by a DIFFERENT system —
// QSRSoft's cash-controls/register tracking vs. its FOB P&L Emp/Mgr Meals component — never
// previously put side by side. mealDiscPct below is the %-of-sales so it is directly comparable
// to that FOB line. kind:'ratio' so metricSumRatio gives the true dollar-weighted Σ$/Σsales
// rollup (CLAUDE.md's "never average averages" / dollar-weight standing rule), not metricAvg's
// mean-of-daily-% -- same shape as empMeal/condiment/statVar/unexplained above.
// direction intentionally UNSET on both -- mirrors empMealAmt/mgrMealAmt's own already-adjudicated
// "operational fact, better:null" ruling just above (signal-registry.js's comment: meal $/counts
// "are operational facts, not a direction this app has ever ruled on, unlike discount/refund/
// override, which are all loss-prevention metrics"). The FOB-side 'empMeal' %'s OWN direction:
// 'lower' a few hundred lines up is a SEPARATE, food-cost-framed ruling on the same real-world
// quantity -- deliberately not carried over here rather than silently overridden.
Object.assign(METRIC_SOURCES, {
  mealDiscAmt: { mode: 'any', srcs: [['opsCashRows', 'mealDiscAmt']],
                 derive: { inputs: ['empMealAmt', 'mgrMealAmt'], fn: (emp, mgr) => (emp || 0) + (mgr || 0) } },
  mealDiscPct: { mode: 'any', derive: { inputs: ['mealDiscAmt', 'sales'],
                 fn: (c, s) => (s > 0 ? c / s : null), kind: 'ratio' } },
});

export const MANUAL_ONLY_METRICS = {
  // Empty as of 2026-08-08. Every metric compute6wk reads now resolves through a chain
  // or a derivation. Kept as the documented home for anything genuinely source-less.
};

// ── Lazy fill for manual-fed sources (#191, 2026-08-11) ─────────────────────
// Manual-fed sources are last-resort fill (CLAUDE.md standing rule) — but until now they were
// loaded EAGERLY at every startup regardless of whether the cloud streams already covered the
// day, which measured at ~21s of a 63s startup (owner's waterfall capture, #191). This lets the
// resolver kick off an on-demand load the first time a metric chain that includes a lazy-fill
// source is actually resolved this session, instead of loading it unconditionally on login.
//
// Deliberately narrow scope, per #191's own suggested sequencing: only auditRows for now — the
// highest-volume (21,929 of ~42,500 T3 rows) manual source, and its 4 chains (empMealAmt,
// mgrMealAmt, manualRefAmt, mgrMealCnt) all place it last, behind glimpseRows/ctrlRows, so on any
// day the cloud already covers it never reaches auditRows at all. laborRows/opsRows/ctrlRows/
// fobRows stay on their existing eager-load path until this is proven out and extended.
//
// This does NOT gap-scope the request (load only the missing loc/date range) — it loads the
// whole stream, once, same shape/cost as the eager load it replaces, just triggered on demand
// instead of unconditionally. Gap-scoping is real future work (a demand queue keyed on
// (stream,loc,range), draining on a debounce) but is not required to capture this win: on a
// session where nothing ever resolves one of these 4 chains, auditRows now never loads at all;
// when something does, it loads exactly once, deduped, same as before.
//
// "Pending must not look like zero" (v4.870 rule): metricDaily/metricSeries's contract is
// unchanged — they return null while a lazy-fill source hasn't resolved yet, exactly like they
// already do during the (now removed) eager-load's own brief loading window. This does not
// introduce a new failure mode, only extends how long that pre-existing window can be. Consumers
// that need to distinguish "still loading" from "no data" (a "load on open" panel, e.g.) should
// call isLazyFillPending(src) and show their own loading state — see store-analytics.js's
// Register Audit tab for the reference implementation.
// #209: wasteRows added — same "load on demand, not eagerly" shape as auditRows, but reached
// via explicit ensureLazyFill('wasteRows') calls (see engine/waste-discipline.js's consumers),
// not through a metricDaily/metricSeries chain — the data-discipline score is a day-presence
// PATTERN analysis over raw rows (mirrors engine/count-cycle.js's shape), not a per-day scalar
// value with a fallback chain, so it doesn't fit METRIC_SOURCES' resolver model.
// Dispatch17 (#292): pmixRows added — same shape as wasteRows again. Product Mix
// (loc,date,item,price) is raw item-level price/mix rows for price-change detection and
// mix-shift analysis, not a per-day scalar metric, so it's a consumer-triggered
// ensureLazyFill('pmixRows') call, not a METRIC_SOURCES chain entry.
// qsrSalesQtrHourRows added for Record Hour (src/engine/record-hour.js) — true
// 15-minute sales buckets (loc, date, qtr_slot) for a real rolling-60-minute sliding
// window, same "raw rows, consumer-triggered, not a per-day scalar" shape as pmixRows.
// ⚠️ CORRECTED 2026-10-13: unlike auditRows/wasteRows/pmixRows, this one WAS added to
// stream-freshness.js's STREAMS array (so scheduled-pull-watchdog.mjs can retrigger a
// dropped cron — a real incident, not hypothetical). The ORIGINAL note here claimed doing
// so "would misread every user who hasn't opened Record Hour as a stale/broken stream" —
// that was never actually true: `_triggerLazyFill` above never sets ds[src] to `[]`, only
// to the real resolved rows once the loader finishes, so streamFreshness()'s own
// Array.isArray guard already treats "not yet loaded" as "no verdict," not "stale." See
// stream-freshness.js's own comment on this key for the full correction.
// peaksSvcRows/peaksSalesRows added (egress audit, 2026-11-20) — the manual "3 Peaks" upload
// stopped 2026-06-30 and its eager load (15,612 rows, 400 days back) was pure dead weight for
// every recency-filtered consumer (their own date filters already return empty against data
// this stale); a non-recency "any row for this loc/date" consumer (graded-visits.js, store-
// dash.js, store-analytics.js) calls ensureLazyFill() on open instead, same reference pattern
// auditRows already established. Both share one loadPeaksRows() fetch — see App.js's
// configureLazyFill wiring.
//
// 🔴 darManualRows renamed to darManualDailyRows 2026-12-02: the raw loader (loadDarManual)
// returns one row per (loc, date, HOUR) — every srcs tuple reading it below had no `aggMode`
// (the default is 'first': "first row that has a real value wins"), so whenever this source
// answered for a day, it silently returned just ONE HOUR's sales/oepe/etc. mislabeled as the
// day's total/average. App.js's loader for this key now pre-aggregates through
// src/engine/dar-manual-daily.js's aggregateDarManualDaily (same one-row-per-day rollup
// aggregateLifelenzDarDaily already does for LifeLenz) before the rows ever reach `ds` — so the
// name change is deliberate, not cosmetic: nothing should re-add a 'darManualRows' (raw hourly)
// entry to any of these chains without the same daily rollup in front of it. See
// memory/finding-dar-manual-daily-aggregation-2026-12-02.md.
export const LAZY_FILL_SOURCES = Object.freeze(['auditRows', 'complianceAuditRows', 'complianceAuditDailyRows', 'employeePerformanceRows', 'payrollReadinessRows', 'wasteRows', 'pmixRows', 'qsrSalesQtrHourRows', 'peaksSvcRows', 'peaksSalesRows', 'darManualDailyRows', 'pmixManualRows', 'qsrActLyRows']);

let _lazyFillHook = null;                 // { setDs, loaders: { [src]: () => Promise<rows> } }
let _lazyGen = 0;                         // bumped by the sign-out wipe; a fetch from an older generation is discarded on arrival
const _lazyState = {};                    // src -> 'pending' | 'loaded' | 'error'
// Curated Home residual-race fix (2026-12-05): a reactive "this source has finished its one
// fetch attempt" signal, additive to the pending/loaded/error state above. Nothing before this
// needed it because every existing LAZY_FILL_SOURCES consumer is itself a component that
// re-renders off its OWN ds/state once `_triggerLazyFill`'s `.then()` calls `setDs` -- the
// consumer doesn't need to know WHEN that happens, only that it eventually will. App.js's
// startup orchestration is different: it wants one boolean ("every stream Curated Home's
// assembleBriefStoreData reads has genuinely landed") computed OUTSIDE any one panel, before
// that panel ever mounts, so it needs an explicit settle notification rather than relying on a
// future re-render to carry the news.
const _lazySettleCbs = {};                // src -> Set<() => void>


// App.js calls this once at startup with the REAL setDs (not the tiered loader's queueing
// shadow — a lazy fill can resolve long after the tiered loader's own queue has been flushed
// and discarded) and the real loader functions it already imports. A no-op before that wiring
// runs (e.g. in tests), which just means lazy sources stay unloaded — the existing behavior for
// any manual source today, before its eager stage completes.
export function configureLazyFill(hook) { _lazyFillHook = hook; }

function _notifyLazySettled(src) {
  const cbs = _lazySettleCbs[src];
  if (!cbs || !cbs.size) return;
  for (const cb of [...cbs]) { try { cb(); } catch {} }
}

function _triggerLazyFill(src) {
  if (!_lazyFillHook || !LAZY_FILL_SOURCES.includes(src)) return;
  if (_lazyState[src] === 'pending' || _lazyState[src] === 'loaded') return;
  const loader = _lazyFillHook.loaders[src];
  if (!loader) return;
  _lazyState[src] = 'pending';
  const gen = _lazyGen;   // a sign-out wipe (resetLazyFillForSignOut) invalidates every fetch started before it
  loader().then(rows => {
    if (gen !== _lazyGen) return;   // the previous user's fetch landing after sign-out: never write it into the next user's ds
    _lazyState[src] = 'loaded';
    // Dispatch #170 hardening: the bounded and WIDE tiers race independently (this
    // function's own guard above only dedupes bounded-vs-bounded). If a wide fetch for
    // this same src already landed first — plausible despite the wide fetch starting
    // later and fetching more, since the two requests are on independent timers with no
    // ordering guarantee — this bounded result is stale and narrower; writing it would
    // silently regress ds[src] back down under a UI that already reports the wide range
    // as loaded (the exact "range option lies about what it shows" bug this dispatch
    // exists to prevent, just via a timing race instead of a design gap). Skip the write;
    // _lazyWideState[src]==='loaded' already means ds[src] holds the wider array.
    if (_lazyWideState[src] === 'loaded') return;
    _lazyFillHook.setDs(prev => (prev ? { ...prev, [src]: rows || [] } : prev));
    _notifyLazySettled(src);
  }).catch(e => {
    if (gen !== _lazyGen) return;
    _lazyState[src] = 'error';   // no auto-retry — matches the eager loaders' own error handling
    console.warn(`[Meridian] lazy-fill ${src} failed:`, e);
    _notifyLazySettled(src);
  });
}

// Home-load hold (2026-12-17, card req-1797517740001 item 5).  The metric resolvers above fire a lazy fill the
// first time a chain that LISTS a lazy source is resolved -- and auditRows sits LAST in four chains
// (empMealAmt/mgrMealAmt/manualRefAmt/mgrMealCnt) that At a Glance's Controls tile resolves on every Home load, so a
// ~76k-row, ~30-page audit_rows fetch (deep offset pages: 24 x 500 at 13:22 UTC) ran inside every Home load even
// though glimpse/ctrl answer first on a covered day.  While the hold is on, an IMPLICIT trigger for a held source is
// only remembered; releasing the hold (App does it when Home has fully settled) replays it, so nothing is lost -- it
// just no longer competes with the load.  An EXPLICIT `ensureLazyFill(src)` (a panel that really needs the rows,
// e.g. Register Audit on open) is never held.
const IMPLICIT_HOLD_SOURCES = Object.freeze(['auditRows']);
let _implicitHold = false;
const _implicitDeferred = new Set();
// EXPLICIT-ONLY sources (2026-12-18, startup audit lever 1): a metric chain that merely LISTS one of these never loads it, not even after the
// Home load settles.  auditRows is the last, deepest-history leg of empMealAmt/mgrMealAmt/manualRefAmt/mgrMealCnt; the implicit demand it
// raised on every Home load fetched ~76k rows (97 requests, ~60 MB) that no Home tile reads.  A panel that really needs the rows calls
// ensureLazyFill('auditRows') on open (Register Audit tab/tile, Data Manager's coverage + manual-pull panels).
const EXPLICIT_ONLY_SOURCES = Object.freeze(['auditRows']);
function _triggerLazyFillImplicit(src) {
  if (EXPLICIT_ONLY_SOURCES.includes(src)) return;
  if (_implicitHold && IMPLICIT_HOLD_SOURCES.includes(src)) { _implicitDeferred.add(src); return; }
  _triggerLazyFill(src);
}
let _implicitHoldReleased = false;
export function holdImplicitLazyFill(on) {
  // One-shot: the hold exists for the FIRST load of a page session. Once released it never re-engages (a re-run
  // of App's mount effect must not re-hold lazy fills for the rest of the session).
  if (on) { if (_implicitHoldReleased) return; _implicitHold = true; return; }
  _implicitHold = false; _implicitHoldReleased = true;
  const pending = [..._implicitDeferred]; _implicitDeferred.clear();
  for (const src of pending) _triggerLazyFill(src);
}
export function isImplicitLazyFillHeld() { return _implicitHold; }

// Curated Home residual-race fix (2026-12-05): fires `cb` once `src` has finished its one fetch
// attempt (loaded OR error — "settled" the way a Promise settles, not "succeeded"). Fires
// immediately, synchronously, if `src` already settled (or was never a LAZY_FILL_SOURCES
// entry, or its fetch was never triggered at all — nothing to wait for either way) by the time
// this is called, so a caller never hangs waiting on a fetch that already finished or that
// nobody is going to start. Returns an unsubscribe function. NOT itself a trigger — pair with
// `ensureLazyFill(src)` (called first) if the caller also needs the fetch to actually start.
export function onLazyFillSettled(src, cb) {
  // Anything other than 'pending' counts as settled here, INCLUDING `undefined` (never
  // triggered at all -- e.g. `src` isn't a LAZY_FILL_SOURCES entry, or `ensureLazyFill(src)` was
  // never called, or `_lazyFillHook`/its loader for `src` doesn't exist so `_triggerLazyFill`
  // returned without ever setting 'pending'). All of those mean "nothing is going to load this,"
  // which is exactly the non-wedging fallback every other startup-readiness flag in App.js
  // already uses (e.g. `setCloudStreamsReady(true)` when `!supabase`) -- a caller waiting on a
  // fetch that will never start must not wait forever.
  if (_lazyState[src] !== 'pending') {
    cb();
    return () => {};
  }
  if (!_lazySettleCbs[src]) _lazySettleCbs[src] = new Set();
  _lazySettleCbs[src].add(cb);
  return () => { _lazySettleCbs[src]?.delete(cb); };
}

// For a "load on open" consumer that reads a lazy-fill source directly (bypassing the resolver)
// to distinguish "still loading" from "genuinely no data" instead of reading an empty array as
// the latter. Also triggers the fill as a side effect, so calling this IS the "demand" signal.
export function ensureLazyFill(src) { _triggerLazyFill(src); return isLazyFillPending(src); }
export function isLazyFillPending(src) { return _lazyState[src] === 'pending'; }
// So a "load on open" consumer can show a visible failed-badge instead of reading a failed
// fetch the same as "loaded, zero rows" — the exact false-all-clear class the FOB Report fix
// (v4.976) addressed for a different stream; #209's waste-discipline UI is the first
// LAZY_FILL_SOURCES consumer that needs this distinction (auditRows' RegisterAuditTab tab
// only ever reports counts, where 0 vs error both read as "nothing to show").
export function isLazyFillError(src) { return _lazyState[src] === 'error'; }

// ── Wide (opt-in) tier — dispatch #170 ─────────────────────────────────────────
// `ensureLazyFill('pmixRows')` alone used to be the ONLY way `ds.pmixRows` ever got
// populated, via a single loader with a fixed 400-day window. Measured live 2026-08-27:
// `qsr_product_mix`'s real data starts 2026-01-01, so 400 days back is not "the last 400
// days" — it's the whole table, and the whole table is 2.5M+ rows and growing (~11K
// rows/day). That single blob is what "Cloud tab never populates, waited several minutes"
// (owner report) actually was — reproduced live: a plain fetch of that window scales at
// ~18K rows/sec measured throughput, so 2.5M rows is ~140s, i.e. "several minutes," not a
// hang, but indistinguishable from one to someone watching a blank panel.
//
// `App.js`'s `configureLazyFill({ loaders: {pmixRows: ...} })` now binds a genuinely
// BOUNDED loader (40 days back — ~430K rows, ~24s measured, comfortably covers
// ProductMixPanel's own 7D/30D quick views). Consumers that need real historical breadth
// — dispatch #169's Signal Lab item picker + Scanner "Item Mix" correlation sweep, and
// ProductMixPanel's own 90D/180D/All range options — opt into the WIDE fetch explicitly
// via `ensureLazyFillWide(src)`, which is registered separately (`wideLoaders`) and, once
// resolved, REPLACES `ds[src]` with the wider array (same field, so every existing reader
// of `ds.pmixRows` — signal-registry.js, events.js, store-dash.js's price-change badge —
// needs no changes; they just eventually see a bigger array). Deliberately a second,
// source-scoped tier rather than a general `ensureLazyFill(src, {range})` API: only
// `pmixRows` has this two-speed need today, and `LAZY_FILL_SOURCES`'s existing
// auditRows/wasteRows callers are unaffected (no `wideLoaders` entry for them → no-op).
const _lazyWideState = {};                // src -> 'pending' | 'loaded' | 'error'
function _triggerLazyFillWide(src) {
  if (!_lazyFillHook || !_lazyFillHook.wideLoaders || !_lazyFillHook.wideLoaders[src]) return;
  if (_lazyWideState[src] === 'pending' || _lazyWideState[src] === 'loaded') return;
  const loader = _lazyFillHook.wideLoaders[src];
  _lazyWideState[src] = 'pending';
  const gen = _lazyGen;
  loader().then(rows => {
    if (gen !== _lazyGen) return;
    _lazyWideState[src] = 'loaded';
    _lazyState[src] = 'loaded';        // keep the plain pending/error read coherent too
    _lazyFillHook.setDs(prev => (prev ? { ...prev, [src]: rows || [] } : prev));
  }).catch(e => {
    if (gen !== _lazyGen) return;
    _lazyWideState[src] = 'error';
    console.warn(`[Meridian] lazy-fill-wide ${src} failed:`, e);
  });
}
export function ensureLazyFillWide(src) { _triggerLazyFillWide(src); return isLazyFillWidePending(src); }
export function isLazyFillWidePending(src) { return _lazyWideState[src] === 'pending'; }
export function isLazyFillWideLoaded(src) { return _lazyWideState[src] === 'loaded'; }
export function isLazyFillWideError(src) { return _lazyWideState[src] === 'error'; }

// Sign-out / user-change wipe (src/lib/device-cache.js): this state is module-level and outlives the signed-in App, so without a reset the NEXT
// user in the same page load would see every source already 'loaded' (no fetch for them) and the hook would still point at the previous
// user's unmounted setDs.  App re-runs configureLazyFill on its next mount.
export function resetLazyFillForSignOut() {
  _lazyGen++;
  _lazyFillHook = null;
  for (const k of Object.keys(_lazyState)) delete _lazyState[k];
  for (const k of Object.keys(_lazyWideState)) delete _lazyWideState[k];
  for (const k of Object.keys(_lazySettleCbs)) delete _lazySettleCbs[k];
  _implicitDeferred.clear();
}
onDeviceCacheClear(resetLazyFillForSignOut);

// Test-only: this module's lazy-fill state is intentionally module-level (one loader per
// source per session, not per-caller), which means it persists across test cases unless reset.
// Not called by application code.
export function _resetLazyFillForTests() {
  _lazyFillHook = null;
  for (const k of Object.keys(_lazyState)) delete _lazyState[k];
  for (const k of Object.keys(_lazyWideState)) delete _lazyWideState[k];
}

const _ok = (v, mode) => v != null && !isNaN(v) && (mode === 'any' ? true : v > 0);

// Newest per-day date present across the CORE daily operating streams — powers a
// "daily data is N days stale" guard so a truncated/stale read can never silently ship
// (Notes: the Jul-2026 data-loss incident). Returns a Date, or null when nothing is loaded.
const _DAILY_STREAMS = ['qsrActSummaryRows', 'salesLedgerRows', 'glimpseRows', 'laborRows', 'opsRows', 'ctrlRows', 'cashRows'];
export function dailyDataFreshness(ds) {
  if (!ds) return null;
  let max = null;
  for (const s of _DAILY_STREAMS) {
    for (const r of (ds[s] || [])) {
      if (!r || !r.date) continue;
      const t = r.date instanceof Date ? r.date.getTime() : Date.parse(r.date);
      if (!isNaN(t) && (max == null || t > max)) max = t;
    }
  }
  return max != null ? new Date(max) : null;
}

// Sources whose OWN r.loc is stored zero-padded rather than the bare-numeric-string
// convention every other source (and every METRIC_SOURCES caller, e.g. DEFAULT_TARGETS'
// own keys) uses. loadQsrFob's own comment in supabase.js explains why the loader itself
// is not changed: four existing consumers already rely on reading it padded. Normalized
// ONLY at this index-building boundary — callers keep passing the same unpadded loc they
// always have, and every other source's indexing is untouched. Without this, a chain
// sourced from qsrFobRows would silently never match and look identical to a genuinely
// manual-only metric — the exact bug class dispatch #64 exists to close, reintroduced by
// the fix itself if this is skipped.
const _PADDED_LOC_SOURCES = new Set(['qsrFobRows']);
const _srcLocKey = (src, rawLoc) => _PADDED_LOC_SOURCES.has(src)
  ? (String(rawLoc).replace(/^0+/, '') || '0')
  : String(rawLoc);

// Lazy per-source index (loc_date → rows[]) and per-loc sorted date keys, cached by SOURCE-ARRAY IDENTITY (2026-12-18, startup audit lever 5).
// It used to be cached non-enumerably on `ds`, and every setDs makes a new ds (spread drops non-enumerable keys), so each big source was re-indexed on every
// commit (10-15 times per Home open).  A WeakMap keyed on the array keeps an untouched source's index across ds copies; a changed source arrives as a NEW array
// (loaders spread/replace; mergeDS copies before pushing) so it misses the cache and is rebuilt -- never stale.  Guard: an entry is dropped if the array's
// length or first/last row changed (an in-place push/pop/splice).  Entries die with their array (WeakMap), so old ds copies are collectable.
const _srcCache = new WeakMap();   // array -> Map(src -> { len, first, last, idx, dates })
function _srcEntry(ds, src) {
  const arr = ds?.[src];
  if (!arr || typeof arr !== 'object') return null;
  let m = _srcCache.get(arr);
  if (!m) { m = new Map(); _srcCache.set(arr, m); }
  const n = arr.length;
  let e = m.get(src);
  if (!e || e.len !== n || e.first !== arr[0] || e.last !== arr[n - 1]) { e = { len: n, first: arr[0], last: arr[n - 1], idx: null, dates: null }; m.set(src, e); }
  return e;
}
// Per-source, per-loc sorted date keys. Built once from the same single pass the index uses.
function _srcDates(ds, src) {
  const e = _srcEntry(ds, src);
  if (!e) return {};
  if (!e.dates) {
    const byLoc = {};
    for (const r of (ds?.[src] || [])) {
      if (!r || r.loc == null || !r.date) continue;
      if (src === 'lifelenzDarDailyRows' && !lifelenzDayComplete(r)) continue;   // partial LifeLenz day yields to the next leg
      const l = _srcLocKey(src, r.loc);
      (byLoc[l] || (byLoc[l] = new Set())).add(_dk(r.date));
    }
    const out = {};
    for (const l in byLoc) out[l] = [...byLoc[l]].sort();
    e.dates = out;
  }
  return e.dates;
}

function _srcIdx(ds, src) {
  const e = _srcEntry(ds, src);
  if (!e) return {};
  if (!e.idx) {
    const idx = {};
    for (const r of (ds?.[src] || [])) {
      if (!r || r.loc == null || !r.date) continue;
      if (src === 'lifelenzDarDailyRows' && !lifelenzDayComplete(r)) continue;   // partial LifeLenz day yields to the next leg
      const k = _srcLocKey(src, r.loc) + '_' + _dk(r.date);
      (idx[k] || (idx[k] = [])).push(r);
    }
    e.idx = idx;
  }
  return e.idx;
}

// Resolves one (src, field) leg's value for a single (loc,date)'s row array. Two aggregation
// modes, selected by the srcs tuple's 4th element:
//   'first' (default) — the existing "first row that has a real value wins" behaviour, correct
//     for every source EXCEPT auditRows, which is one row per (loc,date,EMPLOYEE,register_type)
//     rather than one row per (loc,date) like every other source this engine reads. Taking the
//     first employee's row as "the store's day total" was always silently wrong on any day with
//     more than one employee on the filtered register type — auditRows' per-employee grain never
//     matched the store-day grain every other source (and this metric) actually needs.
//   'sum' — sums `field` across every row in the array that passes `rowFilter` (or all rows, if
//     no filter). Used by the auditRows leg of empMealAmt/mgrMealAmt/mgrMealCnt (dispatch #183,
//     memory/finding-audit-rows-registertype-duplication-2026-08-28.md) to correctly total a
//     store-day's meal $ across all cashier-type employee rows, cashier-only per that finding.
//     A day whose filtered rows sum to a non-positive total (mode 'pos') is treated as "no value
//     from this source," same as a single-row 0 would be — falls through to the next source.
function _resolveLeg(rows, field, mode, rowFilter, aggMode) {
  if (!rows) return undefined;
  if (aggMode === 'sum') {
    let sum = 0, any = false;
    for (const r of rows) {
      if (rowFilter && !rowFilter(r)) continue;
      const v = r[field];
      if (v != null && !isNaN(v)) { sum += v; any = true; }
    }
    return (any && _ok(sum, mode)) ? sum : undefined;
  }
  for (const r of rows) {
    if (rowFilter && !rowFilter(r)) continue;
    const v = r[field];
    if (_ok(v, mode)) return v;
  }
  return undefined;
}

// Single-day value for a metric at (loc, date), auto-first. Returns null if no source has it.
// `derive` is tried as a last resort when no `srcs` entry answers (or a key has no `srcs` at
// all -- a derivation-only chain like avgRate/spph/primeCostPct) -- found + fixed under task
// #86: this previously threw on any derive-only key (`for (const [src] of spec.srcs)` with
// spec.srcs undefined) and never attempted `derive` at all for a key that had BOTH, unlike
// metricSeriesWithSource (metricSeries/metricAvg's shared resolver), which already does both.
// Grepped every call site before fixing -- none hits a derive-only key through metricDaily
// today, so this was a dormant landmine, not a live wrong-answer bug. `_depth` guards cyclic
// definitions, same as metricSeriesWithSource's own derive recursion.
export function metricDaily(ds, loc, date, key, _depth = 0) {
  const spec = METRIC_SOURCES[key];
  if (!ds || !spec) return null;
  if (spec.srcs) {
    for (const [src] of spec.srcs) if (LAZY_FILL_SOURCES.includes(src)) _triggerLazyFillImplicit(src);
    const dkey = String(loc) + '_' + _dk(date);
    for (const [src, field, rowFilter, aggMode] of spec.srcs) {
      const rows = _srcIdx(ds, src)[dkey];
      const v = _resolveLeg(rows, field, spec.mode, rowFilter, aggMode);
      if (v !== undefined) return v;
    }
  }
  if (spec.derive && _depth <= 3) {
    const vals = spec.derive.inputs.map(k => metricDaily(ds, loc, date, k, _depth + 1));
    if (vals.every(v => v != null)) {
      const v = spec.derive.fn(...vals);
      if (_ok(v, spec.mode)) return v;
    }
  }
  return null;
}

// Per-(loc) daily value map over a range, auto-first per day. { dateKey: value }.
// `range.s`/`range.e` may be Date objects OR "YYYY-MM-DD" strings, and row dates may be
// Date objects (cloud streams via _mkDate) OR strings — normalize both sides to
// "YYYY-MM-DD" before comparing so a Date-vs-string mix doesn't silently drop rows
// (a Date >= a bare date-string coerces to NaN and is always false).
// Same per-day resolution as metricSeries, but each entry is { value, source, field } instead
// of a bare number — dispatch #64 needs to know WHICH source answered (to keep a provenance
// column honest), not just the resolved value. metricSeries (below) is a thin wrapper that
// strips this down to { dateKey: value }, so every existing caller keeps its exact contract.
// avgCheck-ONLY resolver — see the `key === 'avgCheck'` branch in metricSeriesWithSource
// for why this exists instead of a `srcs` reorder. Mirrors the generic loop's per-day,
// per-source lookup (same `_srcIdx`/`_srcDates`/`_ok`/`_dk` primitives, same "first hit for
// the day wins" semantics) in three passes instead of one:
//   1. every `srcs` entry EXCEPT `laborRows` (glimpseRows, cashRows, salesLedgerRows today —
//      whatever avgCheck's chain holds besides the one manual source), in their declared order.
//   2. the derive (sales ÷ gc) for any day still unresolved — reuses `spec.derive.fn` and
//      recurses through `metricSeriesWithSource` for the `sales`/`gc` inputs exactly as the
//      shared `_derive` helper does, so the ratio math can never drift from it.
//   3. `laborRows` (or whichever `srcs` entries are manual-fed) LAST, for anything still
//      unresolved — now genuinely last-resort instead of ranked ahead of the derive.
// If avgCheck's own `srcs` array is ever edited so it no longer contains `laborRows`, this
// degrades gracefully to precomputed-then-derive with no manual pass — never a crash.
function _avgCheckSeries(ds, loc, range, spec, _depth) {
  const out = {};
  const L = String(loc);
  const rs = _dk(range.s), re = _dk(range.e);
  for (const [src] of spec.srcs) if (LAZY_FILL_SOURCES.includes(src)) _triggerLazyFillImplicit(src);

  const isManualSrc = s => MANUAL_FED_SOURCES.includes(s);
  const precomputed = spec.srcs.filter(([src]) => !isManualSrc(src));
  const manual = spec.srcs.filter(([src]) => isManualSrc(src));

  // Pass 1 — precomputed auto/emailed sources, auto-first (same as the generic loop).
  const dates = new Set();
  for (const [src] of precomputed) {
    for (const dk of (_srcDates(ds, src)[L] || [])) {
      if (dk >= rs && dk <= re) dates.add(dk);
    }
  }
  for (const dk of dates) {
    for (const [src, field] of precomputed) {
      const rows = _srcIdx(ds, src)[L + '_' + dk];
      if (rows) {
        let hit = false;
        for (const r of rows) { const v = r[field]; if (_ok(v, spec.mode)) { out[dk] = { value: v, source: src, field }; hit = true; break; } }
        if (hit) break;
      }
    }
  }

  // Pass 2 — the derive, ahead of the manual source (this is the actual fix).
  if (spec.derive && _depth <= 3) {
    const parts = spec.derive.inputs.map(k => metricSeriesWithSource(ds, loc, range, k, _depth + 1));
    const derivedDays = new Set(parts.flatMap(p => Object.keys(p)));
    for (const dk of derivedDays) {
      if (out[dk] != null) continue;                    // pass 1 already answered
      const vals = parts.map(p => p[dk]?.value);
      if (vals.some(v => v == null)) continue;           // incomplete inputs → no value
      const v = spec.derive.fn(...vals);
      if (_ok(v, spec.mode)) out[dk] = { value: v, source: 'derived', field: 'avgCheck' };
    }
  }

  // Pass 3 — the manual source(s), now genuinely last-resort.
  for (const [src, field] of manual) {
    for (const dk of (_srcDates(ds, src)[L] || [])) {
      if (dk < rs || dk > re || out[dk] != null) continue;
      const rows = _srcIdx(ds, src)[L + '_' + dk];
      if (rows) for (const r of rows) { const v = r[field]; if (_ok(v, spec.mode)) { out[dk] = { value: v, source: src, field }; break; } }
    }
  }

  return out;
}

export function metricSeriesWithSource(ds, loc, range, key, _depth = 0) {
  const spec = METRIC_SOURCES[key];
  const out = {};
  if (!ds || !spec) return out;

  // avgCheck-ONLY early return — dispatch #182. avgCheck's derive (sales ÷ gc) is an
  // always-available, DAR-backed computation (both inputs resolve auto-first through their
  // OWN chains — see the comment on METRIC_SOURCES.avgCheck) and should outrank `laborRows`,
  // the one purely-manual source in avgCheck's chain, instead of only filling days nothing
  // in `srcs` covers at all. A plain `srcs` reorder can't do this: the generic loop below
  // checks every entry in `spec.srcs` (laborRows included) before `_derive` ever runs, for
  // EVERY metric that uses `derive` — so `derive` is structurally last-resort regardless of
  // where anything sits in `srcs`. Rather than changing that shared order (which would move
  // for every other derive-using metric here too — oepe, r2p, laborPct, spph, cashOSPct,
  // discPct, tRedAPct/tRedBPct, fobPct, and more), this branch gives ONLY avgCheck a
  // different priority, by calling a dedicated resolver instead of falling into the generic
  // path below. Every other key reaches the untouched generic code beneath this branch,
  // unchanged. See _avgCheckSeries just above metricSeriesWithSource.
  if (key === 'avgCheck') return _avgCheckSeries(ds, loc, range, spec, _depth);

  // ── DERIVED metrics ────────────────────────────────────────────────────────
  // Some metrics are not carried by ANY stream but are computable from ones that are.
  // Before this, coverage was judged as "does a source emit this field", which understated
  // what is actually available: sales-per-person-hour is not in any feed, but sales and
  // actual hours both are, so it is resolvable — and computing it per DAY from
  // auto-first inputs is strictly better than reading a manual-only precomputed column.
  //
  // Derivation happens PER DATE, not on aggregates. Deriving from averages would average
  // a ratio (Σsales/n ÷ Σhours/n), which is the "never average an average" error this
  // codebase has been bitten by before. Each day resolves its own inputs auto-first, and a
  // day is emitted only when EVERY input is present for it — a partial input set produces
  // no value rather than a wrong one.
  const _derive = (into) => {
    if (!spec.derive || _depth > 3) return into;      // depth guard: cyclic definitions
    const parts = spec.derive.inputs.map(k => metricSeriesWithSource(ds, loc, range, k, _depth + 1));
    const days = new Set(parts.flatMap(p => Object.keys(p)));
    for (const dk of days) {
      if (into[dk] != null) continue;                 // a real source already answered
      const vals = parts.map(p => p[dk]?.value);
      if (vals.some(v => v == null)) continue;        // incomplete inputs → no value
      const v = spec.derive.fn(...vals);
      if (_ok(v, spec.mode)) into[dk] = { value: v, source: 'derived', field: key };
    }
    return into;
  };
  if (spec.derive && !spec.srcs) return _derive(out);  // derivation-only metric
  for (const [src] of spec.srcs) if (LAZY_FILL_SOURCES.includes(src)) _triggerLazyFillImplicit(src);
  const L = String(loc);
  const rs = _dk(range.s), re = _dk(range.e);
  // Collect every date in range that any source has for this loc, then resolve auto-first.
  //
  // This used to scan the FULL source array on every call. That is fine for a panel
  // resolving one metric, but compute6wk resolves ~18 metrics, 3 times per store, across
  // 27 stores — roughly 4,000 full-array passes over multi-year tables. The comment at the
  // top of compute6wk documents a previous fix for exactly that pathology, so routing it
  // through here without this would have re-created the problem it warns about.
  // _srcDates caches a per-source, per-loc sorted date list on ds, so collection is O(days
  // for this store) instead of O(all rows).
  const dates = new Set();
  for (const [src] of spec.srcs) {
    for (const dk of (_srcDates(ds, src)[L] || [])) {
      if (dk >= rs && dk <= re) dates.add(dk);
    }
  }
  for (const dk of dates) {
    for (const [src, field, rowFilter, aggMode] of spec.srcs) {
      const rows = _srcIdx(ds, src)[L + '_' + dk];
      const v = _resolveLeg(rows, field, spec.mode, rowFilter, aggMode);
      if (v !== undefined) { out[dk] = { value: v, source: src, field }; break; }
    }
  }
  // LAST RESORT: compute the metric for days no source could answer. A precomputed value
  // from a real source always wins — derivation only fills gaps. This matters for TPPH: a
  // day with Glimpse (guest counts) and Controls (hours) but no DAR previously produced
  // nothing, even though both halves of transactions ÷ hours were sitting right there.
  return _derive(out);
}

export function metricSeries(ds, loc, range, key, _depth = 0) {
  const withSrc = metricSeriesWithSource(ds, loc, range, key, _depth);
  const out = {};
  for (const dk in withSrc) out[dk] = withSrc[dk].value;
  return out;
}

// Detects the EXACT masking signature behind the 2026-12-15 cash_os_pct bug (memory/finding-
// cash-sheet-os-pct-never-derived-2026-12-15.md): a resolved cashOSPct of exactly 0 for a day
// whose SOURCE ROW was not itself derived (source !== 'derived' — the derive fn already
// guards div-by-zero into null, never a false 0) while that same day's raw cashOSAmt is
// genuinely non-zero. all_net_sales > 0 and cash_os != 0 can never legitimately produce a
// literal 0.00000 percentage — if this ever returns true, the stored percentage and the
// stored dollar figure have gone inconsistent again (a still-un-backfilled historical row, a
// parser regression, or a backfill that hasn't finished), and the caller should NOT trust
// cashOSPct for this store/window. This is a live correctness check, not a one-time migration
// flag — it keeps checking the invariant every time the CRITICAL cash-integrity alert would
// fire, so "the parser fix shipped" can never again be mistaken for "the number is right."
export function cashOSPctMaskedZero(ds, loc, range) {
  const series = metricSeriesWithSource(ds, loc, range, 'cashOSPct');
  for (const dk in series) {
    const { value, source } = series[dk];
    if (value !== 0 || source === 'derived') continue;
    const amt = metricDaily(ds, loc, new Date(dk + 'T12:00:00'), 'cashOSAmt');
    if (amt != null && Math.abs(amt) > 1) return true;
  }
  return false;
}

// Mean of the daily values across one or more locs over a range (auto-first per day).
// The standard aggregate for a RATE metric (labor %, OEPE, TPPH…) — never averages a
// pre-rolled average, it means the raw daily values from the freshest source per day.
export function metricAvg(ds, locs, range, key) {
  const list = Array.isArray(locs) ? locs : [locs];
  let sum = 0, n = 0;
  for (const loc of list) {
    const s = metricSeries(ds, loc, range, key);
    for (const k in s) { sum += s[k]; n++; }
  }
  return n ? sum / n : null;
}

// ── metricSumCoverage — the general SUM-type completeness signal (2026-12-14, "presence vs
// completeness guard" audit) ─────────────────────────────────────────────────────────────────
// computeWeeklyTrend (at-a-glance.js, dispatch #300) already gates its district-$-total on
// whether a (loc x day) window's cells are actually PRESENT — coverage = daysPresent / expected
// — rather than summing whatever happens to resolve and calling it the period total. That guard
// was built once, inline, for exactly one chart. This is the same arithmetic pulled out so any
// OTHER sum-type period total (a $ total, a guest-count total — never a rate/ratio, which
// metricSumRatio above already protects a different way) can expose the identical signal instead
// of summing with zero completeness awareness, which is what a grep of this codebase found at
// several call sites (sumSeries in one-pager-data.js, districtActual in tracking-to-plan.js) when
// auditing the same class of gap that let a severely-partial DAR-pause-transition day (Nov 17,
// 2026 — ~24% of a real day, still "present" so it counted at face value) silently drag the
// 6-Week Sales Trend's one week into a false -6.40% comp before the underlying row was corrected
// (memory/finding-nov17-dar-pause-partial-day-correction-2026-12-14.md).
//
// Returns the SUM (never an average) plus how much of the requested (loc x day) grid actually
// resolved a value, so a caller can decide what "too sparse to trust" means for its own display
// — this file doesn't make that call. Mirrors metricSeries' own day-keying (`_dk`, UTC-based) so a
// caller's range can be Date objects OR 'YYYY-MM-DD' strings interchangeably, same as every other
// metricSeries()-based helper in this file.
//
// NOTE: like computeWeeklyTrend's own guard, this only detects an ABSENT (loc,day) cell, never a
// cell that resolved a real-looking value far below what that day actually did (a present-but-
// wrong row — the literal Nov 17 case above). No field in this data model distinguishes "a
// genuinely slow/closed hour" from "the pull stopped here" (CLAUDE.md's hour_slot-completeness
// note makes the same point for qsr_daily_activity_rollup's always-24-slot shape) — that class of
// error has no structural guard and is caught by reconciling against ground truth, not code.
export function metricSumCoverage(ds, locs, range, key) {
  const list = Array.isArray(locs) ? locs : [locs];
  const rs = _dk(range.s), re = _dk(range.e);
  const expectedDaysPerLoc = Math.max(1, Math.round((new Date(re) - new Date(rs)) / 86400000) + 1);
  const expected = list.length * expectedDaysPerLoc;
  let sum = 0, days = 0;
  for (const loc of list) {
    const series = metricSeries(ds, loc, range, key);
    const vals = Object.values(series);
    days += vals.length;
    sum += vals.reduce((a, b) => a + b, 0);
  }
  return { sum, days, expectedDays: expected, coverage: expected > 0 ? days / expected : 0 };
}

// Dispatch #77's deferred numerator/denominator gap, resolved. A ratio metric's `derive` is
// marked `kind: 'ratio'` exactly when its two `inputs` genuinely ARE [numerator, denominator]
// (a plain division) — NOT every 2-input derive (oppCostDollar's gap*rate is a PRODUCT,
// actVsSched's act-sched is a DIFFERENCE; neither is summable as parts). This is a deliberate,
// curated marker rather than "any derive with 2 inputs," so this function can never
// misinterpret a non-ratio formula as one.
//
// Returns the TRUE period/scope rollup — Σnumerator ÷ Σdenominator — as opposed to metricAvg's
// mean-of-daily-ratios. This is the fix for the measured gap that motivated this work: SPPH on
// store 5985 for 2026-08 was $70.18/hr mean-of-daily vs $67.04/hr Sum/Sum, a 4.5% gap (this
// file's own ROLLUP CAVEAT comment above DERIVED_METRICS). Every ratio metric with a declared
// numerator/denominator gets the same fix, not just the one instance that happened to get
// measured.
//
// Each DAY counts only when BOTH legs resolve for it (mirrors metricSeriesWithSource's own
// derive() contract: a partial input set contributes nothing rather than a wrong number) — so a
// day covered only by a manual upload that lacks one leg (e.g. Controls has no net-sales-$
// column) is silently excluded from the sum rather than guessed.
//
// Returns null when the metric has no declared ratio parts, or when nothing resolves both legs
// for any day in range — callers must NOT fall back to metricAvg and present it as the same
// number; null is a real "cannot compute Sum/Sum here" signal, not "zero."
export function metricSumRatio(ds, locs, range, key) {
  const spec = METRIC_SOURCES[key];
  if (spec?.derive?.kind !== 'ratio') return null;
  const [numKey, denKey] = spec.derive.inputs;
  const list = Array.isArray(locs) ? locs : [locs];
  let numSum = 0, denSum = 0, n = 0, weighted = 0;
  for (const loc of list) {
    const numSeries = metricSeries(ds, loc, range, numKey);
    const denSeries = metricSeries(ds, loc, range, denKey);
    // Opt-in (derive.numFromRate, laborPct only): a day with a resolved denominator but NO numerator
    // takes numerator = (the metric's own precomputed per-day rate) x denominator. `derived` entries
    // are skipped -- they are num/den by construction, so they add nothing and would be circular.
    let rateSeries = null;
    if (spec.derive.numFromRate) {
      const full = metricSeriesWithSource(ds, loc, range, key);
      rateSeries = {};
      for (const dk in full) if (full[dk].source !== 'derived') rateSeries[dk] = full[dk].value;
    }
    for (const dk in denSeries) {
      let num = numSeries[dk];
      if (num == null && rateSeries && rateSeries[dk] != null) num = rateSeries[dk] * denSeries[dk];
      if (num == null) continue;
      numSum += num;
      denSum += denSeries[dk];
      n++;
      if (denSeries[dk] > 0) weighted++; // post-pause DAR rows carry explicit 0/0 legs: counted in n, but they weigh nothing
    }
  }
  return n && denSum > 0 ? { value: numSum / denSum, n, weighted, numSum, denSum } : null;
}

// Every METRIC_SOURCES key whose derive declares a real [numerator, denominator] pair — the set
// metricSumRatio can compute a true Sum/Sum for. Deliberately a curated subset of the metrics
// with a `derive` at all (see metricSumRatio's own comment on why not every derive qualifies).
export function rollupCapableMetricKeys() {
  return Object.keys(METRIC_SOURCES).filter(k => METRIC_SOURCES[k].derive?.kind === 'ratio');
}

// ── metricRate — the standard "period rate" accessor for a ratio metric (dispatch #153,
// relocated + reused by dispatch #155) ──────────────────────────────────────────────────────
// metricAvg is a flat MEAN OF DAILY VALUES, which blends an in-progress, still-incomplete
// business day into a "current period" average at FULL WEIGHT — qsr_daily_activity_rollup
// always carries the full 24-hour_slot shape even mid-day (future hours zero-filled, not
// absent), so an incomplete day is structurally indistinguishable from a complete one and can
// read as an implausibly fast/high figure purely from being incomplete (see CLAUDE.md's DAR/
// hour_slot completeness note). metricSumRatio fixes this for a real ratio metric by summing
// the raw numerator/denominator legs across the range, so a low-volume in-progress day
// naturally contributes proportionally less instead of being averaged in as if representative.
//
// metricRate tries metricSumRatio FIRST and falls back to metricAvg ONLY when metricSumRatio
// has nothing to compute (no day in range resolves both raw legs — e.g. a store with no DAR
// rows this period, only a manual Ops Report upload of the precomputed field). Never silently
// drop a number that used to display.
//
// Originally dispatch #153's private `rateMetric` helper in one-pager-data.js (the Leadership
// One-Pager's 3 call sites). Relocated here and renamed `metricRate` under dispatch #155 so it
// can be shared across every call site in the app that reads oepe/r2p/tpph (or any other
// ratio-marked metric) over a range that can include the current, still-open period — NOT
// renamed `rateMetric` to avoid colliding with the unrelated, already-exported
// `rateMetric(actual, target, metricCfg)` 1-4 scoring function in engine/review-engine.js.
//
// COVERAGE (2026-12-17, Targets vs Actual audit): a sum-ratio is only the right answer when its legs span every day the metric itself
// resolves. When a leg stops early (the DAR legs end at the 2026-11-17 compliance pause while the per-day Operations Report fields
// keep going), metricSumRatio silently answers for the covered days only -- November OEPE/KVS/Avg Check/T-Red described Nov 1-17 and
// read as the whole month (the post-pause DAR rows are present but carry explicit 0 legs, so coverage is counted in days that
// actually carry denominator weight, `weighted`, not in rows seen, `n`). So if the series metricAvg reads has more (loc x day) cells than the legs resolved, the window is only
// partly covered by the ratio and the full-window mean-of-daily path answers instead. Complete coverage is byte-identical to before.
export function metricRate(ds, locs, range, key) {
  const sumRatio = metricSumRatio(ds, locs, range, key);
  if (!sumRatio) return metricAvg(ds, locs, range, key);
  const list = Array.isArray(locs) ? locs : [locs];
  let seriesCells = 0;
  for (const loc of list) seriesCells += Object.keys(metricSeries(ds, loc, range, key)).length;
  // Only a REAL gap flips it. Measured live 2026-12-17 (all 27 stores + district, every ratio metric, Oct/Nov/Dec/last-7/last-30 windows):
  // stray uncovered cells (one store-day without a base, a closed store) sit at 0.5%-6.5% of a window's cells, while the compliance-pause
  // gap sits at 40%+ (13 of 30 Nov days). A single missing day, or an in-progress day (present with partial legs, so it IS weighted),
  // must never turn the whole window into a mean of daily percentages. 20% is 3x the largest stray share and half the smallest real gap.
  const uncovered = seriesCells - sumRatio.weighted;
  return uncovered > RATE_GAP_SHARE * seriesCells ? metricAvg(ds, locs, range, key) : sumRatio.value;
}
const RATE_GAP_SHARE = 0.2;

// Dispatch #77 -- the one place a consumer (e.g. Top/Bottom Performers) asks "which way is
// good" for a metric. Returns 'lower' | 'higher' | null -- null means genuinely undecided
// (see METRIC_SOURCES header comment for park/actVsNeed, the two deliberate omissions), not
// "not yet implemented." A ranking must treat null as NOT rankable, never default to a guess.
export function metricDirection(key) {
  return METRIC_SOURCES[key]?.direction ?? null;
}

// Every METRIC_SOURCES key with a resolved direction -- the set a ranking is allowed to build
// on. Deliberately excludes anything metricDirection() would return null for.
export function rankableMetricKeys() {
  return Object.keys(METRIC_SOURCES).filter(k => METRIC_SOURCES[k].direction != null);
}
