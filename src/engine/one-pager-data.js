// @ts-nocheck
// ── One-Pager data adapter (ds → engine inputs) ───────────────────────────────
// The ONLY ds/stream-coupled layer of the One-Pager. Maps the live dataset +
// qsr_fob rows into the normalized per-store inputs the pure engines consume
// (opportunity.js / one-pager.js). Sources metrics through the shared resolvers
// (metric-source auto-first, DEFAULT_TARGETS) and uses the dashboard's canonical
// dollar-weighted FOB% (Σ components ÷ Σ prodSales) — never a re-derived formula.
import { metricSeries, metricAvg, metricRate, metricSumCoverage } from './metric-source.js';
import { matchedVsLY } from './vs-ly.js';
import { computeScheduleRollup, FIXED_FLOOR_SEG_MIN, FIXED_FLOOR_SEG_MAX, FIXED_FLOOR_COMBINED_MAX } from './schedule-summary.js';
import { resolveLaborTarget } from './labor-basis.js';
import { DEFAULT_TARGETS } from '../constants.js';

const unpad = l => String(l || '').replace(/^0+/, '') || String(l || '');
const monthOf = d => (typeof d === 'string' ? d : (d && d.toISOString ? d.toISOString() : '')).slice(0, 7);
const inRange = (d, range) => { const k = (typeof d === 'string' ? d : (d && d.toISOString ? d.toISOString() : '')).slice(0, 10); return k >= range.s && k <= range.e; };

// Sum / count of a metric's daily values for one loc over a range (auto-first per day).
// `coverage` (2026-12-14, "presence vs completeness guard" audit — see metricSumCoverage's own
// comment in metric-source.js) is additive: every existing caller that only reads `.sum`/`.days`
// is unaffected. It is daysPresent/expectedDays for this ONE loc over `range` — the same signal
// computeWeeklyTrend already gates the 6-Week Sales Trend chart on, now available to every other
// sum-type consumer of this helper (netSales/gc/projGC/projSales below, buildMetricNow's gc,
// buildPerLocationRows' netSales, buildReviewActuals' projSales) without each one re-deriving it.
// Exposed here, not acted on here — whether/how the One-Pager should surface a low-coverage
// window is a display judgment call, left to the caller (see memory/finding-completeness-
// guard-audit-2026-12-14.md for why this file doesn't also gate netSales itself).
function sumSeries(ds, loc, range, key) {
  const { sum, days, coverage } = metricSumCoverage(ds, loc, range, key);
  return { sum, days, coverage };
}

// Dispatch #153 (2026-08-27) — OEPE/R2P/TPPH current-period figures. metricAvg is a flat
// mean of each day's already-resolved value, so an in-progress "today" (qsr_daily_activity_
// rollup always carries the full 24-hour_slot shape, future hours zero-filled rather than
// absent — structurally indistinguishable from a complete day) blends into the "current week"
// with the SAME weight as a genuinely finished day. metricSumRatio computes the true
// Σnumerator ÷ Σdenominator instead, so a low-volume in-progress day naturally contributes
// proportionally less rather than being averaged in as if representative.
// Relocated to metric-source.js as `metricRate` under dispatch #155 so every other call site
// in the app with this same "range can include the current period" shape can share the exact
// same fallback logic instead of a second copy — see that function's own comment for the
// rename rationale (avoiding a name collision with review-engine.js's unrelated `rateMetric`
// scoring function). Kept imported here under its original name at every call site below.

// ── qsr_fob snapshot math (2026-08-03 fix) ─────────────────────────────────────
// qsr_fob is pulled ONE API CALL PER DATE, but QSRSoft's Food-Over-Base endpoint is
// MONTH-KEYED: every row for a given (loc, month) carries the CUMULATIVE month-to-date
// total as of that pull day, not a standalone daily delta (proven in the FOB-30x
// investigation — fobSnapshotByStore in eom-inventory.js takes the LATEST row per
// month, never sums, and is unit-tested against exactly this shape). A period total is
// therefore snapshot(periodEnd) − snapshot(dayBeforePeriodStart), NOT Σ every row in
// range — summing multiple days double/triple/N-counts the same running total (the
// exact "FOB$ ≈30×, FOB% still right because both sides inflated" signature). This was
// a genuine gap: fobByRange predates that finding and summed every in-range row.
const _dk = d => (typeof d === 'string' ? d : (d && d.toISOString ? d.toISOString() : '')).slice(0, 10);
const _monthStart = ym => ym + '-01';
const _dayBefore = dateStr => { const dt = new Date(dateStr + 'T00:00:00'); dt.setDate(dt.getDate() - 1); return dt.toISOString().slice(0, 10); };
const _monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).toISOString().slice(0, 10); };

// Latest row for `loc` in month `ym` with date ≤ `onOrBefore` (null = no data that far back).
// Prefers the latest row that has a POSITIVE current-year prodSalesAmt over a literal latest
// date — a same-day pull can land a component-only/broken snapshot (waste$ present, sales 0),
// and picking that as "the" snapshot would zero out an otherwise-good cumulative total (the
// same defensive guard fobByRange always had, now applied to snapshot selection instead of
// per-row summing). Falls back to the literal latest only when NOTHING that month has sales.
function _snapshotAsOf(fobRows, loc, ym, onOrBefore) {
  let best = null, bestKey = null, bestPos = null, bestPosKey = null;
  for (const r of fobRows) {
    if (unpad(r.loc) !== loc) continue;
    const k = _dk(r.date);
    if (k.slice(0, 7) !== ym) continue;
    if (k > onOrBefore) continue;
    if (!best || k > bestKey) { best = r; bestKey = k; }
    if ((r.prodSalesAmt || 0) > 0 && (!bestPos || k > bestPosKey)) { bestPos = r; bestPosKey = k; }
  }
  return bestPos || best;
}
const _FOB_FIELDS = ['prodSalesAmt', 'compWasteAmt', 'rawWasteAmt', 'condimentsAmt', 'empMgrMealsAmt', 'statVarianceAmt', 'unexplainedAmt'];
const _LY_FOB_FIELDS = ['lyProdSalesAmt', 'lyCompWasteAmt', 'lyRawWasteAmt', 'lyCondimentsAmt', 'lyEmpMgrMealsAmt', 'lyStatVarianceAmt', 'lyUnexplainedAmt'];
// end − base, field by field (missing/null on either side treated as 0).
function _diffFields(fields, end, base) {
  const out = {};
  for (const f of fields) out[f] = (end?.[f] || 0) - (base?.[f] || 0);
  return out;
}

// Canonical dollar-weighted FOB over a range, per loc: Σ components ÷ Σ prodSales, where
// each component is the SNAPSHOT-DIFFERENCED period total (see above), summed across
// every calendar month the range touches (so a range spanning a month boundary — e.g.
// "last 7 days" near the 1st — differences each month's segment separately, never
// bleeding one month's cumulative baseline into the next). A component-only result
// (prodSales delta ≤ 0) is skipped — same guard as before, now applied to the delta.
//
// ⚠️ MID-MONTH-WINDOW FALLBACK (found live 2026-08-27 — Leadership One-Pager's "Week of
// Aug 19" FOB tile showing $0/blank while its own YTD figure worked fine). Measured
// directly against production `qsr_fob`: this feed's own `actualFoodOverBase` report
// settles ONCE near each month's start (sometimes with a late correction days later) and
// then holds that exact same cumulative value for the rest of the month — e.g. store 6178
// held 282347.08 unchanged for all 26 days from Aug 1 through Aug 26. So for ANY window
// that starts after that month's settle date, baseSnap and endSnap are IDENTICAL by
// construction and the diff is always exactly zero — not a data gap, a structural
// mismatch between this source's once-a-month cadence and a sub-month window. Confirmed
// across multiple stores/months before concluding this, per this project's "measure it,
// don't reason about it" rule.
// Owner directive 2026-08-27, after an audit surfaced the multi-month-window residual of
// the same issue (a week spanning a month's start would attribute that WHOLE month's
// total to a window that only actually covers a few of its days): *"whatever the latest
// data pulled is the number that should be used."* This source cannot support a true
// sub-month delta at ANY window shape — a per-segment fallback to the latest settled
// snapshot is the correct, honest answer everywhere the diff comes out non-positive
// despite real data existing, not just inside a single-month window. So the fallback
// below is UNCONDITIONAL on segment count: every month segment independently falls back
// to its own latest-pulled total when it has no distinguishable in-month delta, whether
// the overall range spans one month or several.
export function fobByRange(fobRows, range) {
  const rows = fobRows || [];
  const acc = {};
  const at = loc => acc[loc] || (acc[loc] = { prodSales: 0, fob$: 0, lyProdSales: 0, lyFob$: 0 });
  const locs = new Set(rows.map(r => unpad(r.loc)));
  const months = [];
  { let ym = range.s.slice(0, 7); const endYm = range.e.slice(0, 7);
    while (ym <= endYm) { months.push(ym); const [y, m] = ym.split('-').map(Number); ym = new Date(y, m, 1).toISOString().slice(0, 7); } }
  for (const loc of locs) {
    const a = at(loc);
    for (const ym of months) {
      const segStart = range.s > _monthStart(ym) ? range.s : _monthStart(ym);
      const segEnd = range.e < _monthEnd(ym) ? range.e : _monthEnd(ym);
      const endSnap = _snapshotAsOf(rows, loc, ym, segEnd);
      let baseSnap = segStart === _monthStart(ym) ? null : _snapshotAsOf(rows, loc, ym, _dayBefore(segStart));
      if (!endSnap) continue;
      let cur = _diffFields(_FOB_FIELDS, endSnap, baseSnap);
      if (cur.prodSalesAmt <= 0 && baseSnap && (endSnap.prodSalesAmt || 0) > 0) {
        baseSnap = null;                                  // latest-pulled fallback — see header comment
        cur = _diffFields(_FOB_FIELDS, endSnap, baseSnap);
      }
      if (cur.prodSalesAmt > 0) {
        a.prodSales += cur.prodSalesAmt;
        a.fob$ += cur.compWasteAmt + cur.rawWasteAmt + cur.condimentsAmt + cur.empMgrMealsAmt + cur.statVarianceAmt + cur.unexplainedAmt;
      }
      const ly = _diffFields(_LY_FOB_FIELDS, endSnap, baseSnap);
      if (ly.lyProdSalesAmt > 0) {
        a.lyProdSales += ly.lyProdSalesAmt;
        a.lyFob$ += ly.lyCompWasteAmt + ly.lyRawWasteAmt + ly.lyCondimentsAmt + ly.lyEmpMgrMealsAmt + ly.lyStatVarianceAmt + ly.lyUnexplainedAmt;
      }
    }
  }
  for (const loc in acc) {
    const a = acc[loc];
    a.fobPct = a.prodSales ? a.fob$ / a.prodSales : null;
    a.lyFobPct = a.lyProdSales ? a.lyFob$ / a.lyProdSales : null;
  }
  return acc;
}

// Per-store inputs for computeOpportunity(). `range` = { s, e } ISO date strings.
// WINDOW-CONSISTENCY (Notes 32 C): every pillar uses the SAME window's sales, guests
// and day-count. We deliberately do NOT fall back to the FOB row's prodSales for
// netSales/avgCheck — that figure spans the FOB report's period (often a full month),
// and mixing a monthly sales base into a weekly window inflates avgCheck (monthly $ ÷
// weekly guests) which blows up the GC opportunity pillar (the "weekly = way too high"
// bug). The food pillar applies the FOB% RATE to the window's own sales so a monthly
// FOB row can't overstate a weekly food$. The canonical FOB% (for the header tile) still
// uses the fob rows' own base, carried separately as fobProdSales.
export function buildOnePagerInputs(ds, fobRows, locs, range) {
  const fob = fobByRange(fobRows, range);
  return (locs || []).map(loc => {
    const L = unpad(loc);
    const t = DEFAULT_TARGETS[L] || {};
    const sales = sumSeries(ds, loc, range, 'sales');
    const gc = sumSeries(ds, loc, range, 'gc');
    const projGc = sumSeries(ds, loc, range, 'projGC');     // QSRSoft plan guests (pace baseline)
    const projSales = sumSeries(ds, loc, range, 'projSales'); // QSRSoft plan product sales $
    const f = fob[L] || {};
    const days = sales.days || gc.days || 0;
    const netSales = sales.sum || 0;                     // window sales only — no monthly fallback
    const avgCheck = (netSales > 0 && gc.sum > 0) ? netSales / gc.sum : (t.tAvgCheck ?? null);
    return {
      loc: L,
      netSales,
      prodSales: netSales,               // food-opportunity base = the window's own sales
      fobProdSales: f.prodSales ?? null, // canonical FOB% denominator (fob rows' own period base)
      days,
      avgCheck,
      laborPctActual: metricAvg(ds, loc, range, 'laborPct'),
      laborPctTarget: resolveLaborTarget(t), // #164: same basis as computeOpsScore (tCrewLabor)
      fobPctActual: f.fobPct ?? null,
      fobPctTarget: t.tFOBTarget ?? null,
      gcPerDayActual: days ? gc.sum / days : null,
      // Pace-to-projection: expected GC/day from QSRSoft's own plan over the matched days.
      gcPerDayTarget: projGc.days ? projGc.sum / projGc.days : null,
      // Sales-to-plan (the GC/traffic opportunity, tied to Projected Prod Sales — Notes 35):
      // per-DAY figures so different day-coverage between actual & plan can't skew the gap.
      // gc$ = pos0(projSales/day − actualSales/day) × days — a bounded, sane $ shortfall vs plan.
      salesPerDay:     days ? netSales / days : null,
      projSalesPerDay: projSales.days ? projSales.sum / projSales.days : null,
      // Additive, 2026-12-14 (completeness-guard audit) — daysPresent/expectedDays for netSales'
      // own window, the same (loc x day) presence signal computeWeeklyTrend already gates the
      // 6-Week Sales Trend chart on. Not acted on here (netSales/avgCheck/the header $ figures
      // above are unchanged) — whether the One-Pager should show a low-coverage flag is a display
      // decision for the owner, not decided by this data-adapter layer. See that audit's memory
      // file for why.
      salesCoverage: sales.coverage,
    };
  });
}

// Current value of each follow-up-tracked metric, per loc, over the range — feeds
// reconcileFollowUps(). Rates via metricAvg; fob% via the canonical formula; gc/day derived.
export function buildMetricNow(ds, fobRows, locs, range) {
  const fob = fobByRange(fobRows, range);
  const out = {};
  for (const loc of (locs || [])) {
    const L = unpad(loc);
    const gc = sumSeries(ds, loc, range, 'gc');
    out[L] = {
      laborPct: metricAvg(ds, loc, range, 'laborPct'),
      fobPct: (fob[L] || {}).fobPct ?? null,
      oepe: metricRate(ds, loc, range, 'oepe'),
      r2p: metricRate(ds, loc, range, 'r2p'),
      kvst: metricRate(ds, loc, range, 'kvst'), // dispatch #221 — kvst is now kind:'ratio' too
      gcPerDay: gc.days ? gc.sum / gc.days : null,
    };
  }
  return out;
}

// Per-location breakdown (Notes 33 B#10) — one row per store in the selected scope, so
// the page rolls up to the group AND lists its locations individually (screen + print).
// Same shared sourcing as the header (metric-source auto-first, canonical FOB%, matched
// vs-LY) so a store row reconciles to the roll-up. `opp` (computeOpportunity result)
// supplies the per-store recoverable $. Sorted worst-sales-vs-LY first (where to look).
export function buildPerLocationRows(ds, fobRows, locs, range, opp) {
  const fob = fobByRange(fobRows, range);
  const oppByLoc = {};
  for (const p of (opp?.perStore || [])) oppByLoc[unpad(p.loc)] = p;
  const rows = (locs || []).map(loc => {
    const L = unpad(loc);
    const t = DEFAULT_TARGETS[L] || {};
    const sales = sumSeries(ds, loc, range, 'sales');
    const vsLY = matchedVsLY(ds, [loc], range, 'sales');
    const f = fob[L] || {};
    const o = oppByLoc[L] || {};
    // Recoverable $ normalized to a WEEKLY figure (matches the suggested-actions framing).
    const oppWk = (o.total$ != null && o.days > 0) ? o.total$ * 7 / o.days : (o.total$ ?? null);
    return {
      loc: L,
      netSales: sales.sum || 0,
      salesVsLYPct: vsLY.pct != null ? vsLY.pct * 100 : null,
      fobPct: f.fobPct ?? null,       fobTarget: t.tFOBTarget ?? null,
      laborPct: metricAvg(ds, loc, range, 'laborPct'), laborTarget: resolveLaborTarget(t), // #164
      oepe: metricRate(ds, loc, range, 'oepe'),        oepeTarget: t.tOepe ?? null,
      r2p: metricRate(ds, loc, range, 'r2p'),          r2pTarget: t.tR2p ?? null,
      oppWk: oppWk,
    };
  });
  // Worst sales-vs-LY first; stores with no vs-LY sink to the bottom.
  return rows.sort((a, b) => (a.salesVsLYPct ?? 1e9) - (b.salesVsLYPct ?? 1e9));
}

// Weekly-Review scorecard actuals that DON'T live in the header current-state grid
// (Notes 35): GC vs LY, Voice OSAT / Accuracy-B2B (monthly SMG FullScale), KVS time,
// and the scope's PROJECTED product sales (the Product-Sales "target"). Kept here — the
// one ds-coupled layer — so weeklyReviewHtml stays presentation-only. Returns fractions
// for %-metrics (valFmt ×100), seconds for KVS, $ for projSales; null when absent.
export function buildReviewActuals(ds, locs, range) {
  const locSet = new Set((locs || []).map(unpad));
  const gcv = matchedVsLY(ds, locs, range, 'gc');   // matched-day current-vs-LY guest counts
  // Voice OSAT / B2B — the most recent month present in smgFullscale for the scope,
  // simple mean across the scope's stores (CSAT %, no natural $ weight).
  const smg = ds?.smgFullscale || [];
  let bestY = 0, bestM = 0, bestKey = -1;
  for (const r of smg) {
    if (!locSet.has(unpad(r.loc)) || !r.year || !r.month) continue;
    const k = r.year * 12 + r.month;
    if (k > bestKey) { bestKey = k; bestY = r.year; bestM = r.month; }
  }
  // Response-count (n) weighted mean of a CSAT % across the scope's stores for the latest month:
  // Σ(pct·n)/Σn — the correct roll-up (never average averages). Falls back to a simple mean only
  // when response counts aren't present (legacy Small-Graph uploads, or pre-migration rows with
  // null n). The FullScale "Combined" row's weighted value is reproduced this way. (Notes 36 #7)
  const meanField = (field) => {
    if (bestKey < 0) return null;
    const rows = smg.filter(r => locSet.has(unpad(r.loc)) && (r.year * 12 + r.month) === bestKey && r[field] != null && !isNaN(r[field]));
    if (!rows.length) return null;
    const weighted = rows.every(r => typeof r.n === 'number' && r.n > 0);
    if (weighted) {
      const num = rows.reduce((s, r) => s + r[field] * r.n, 0);
      const den = rows.reduce((s, r) => s + r.n, 0);
      return den > 0 ? num / den : null;
    }
    return rows.reduce((s, r) => s + r[field], 0) / rows.length;
  };
  // Projected product sales over the window (scope sum) — Product-Sales target.
  let projSales = 0, hasProj = false;
  for (const loc of (locs || [])) { const s = sumSeries(ds, loc, range, 'projSales'); if (s.days) { projSales += s.sum; hasProj = true; } }
  // Digital App % of Sales — QSRSoft's official "Digital App" metric (Mobile Order Ahead +
  // Scanned Offers + Loyalty Self-ID + Internal/GMA Delivery — see reference-digital-app-formula),
  // NOT the broader delivery/mop/kiosk channel-mix % shown elsewhere. Sourced from
  // ds.digitalAppRows (digital_app_monthly, appPctSales already = appSales÷allNetSales per
  // loc/month). Dollar-weighted over the scope: reconstruct each row's total sales as
  // appSales÷appPctSales (exact, since appPctSales IS that ratio) and Σapp÷Σtotal — never an
  // average of per-store %s. Monthly granularity, so match any month overlapping the range.
  const digRows = (ds && ds.digitalAppRows) || [];
  const rangeM0 = range.s.slice(0, 7), rangeM1 = range.e.slice(0, 7);
  let digAppSum = 0, digTotSum = 0;
  for (const r of digRows) {
    if (!locSet.has(unpad(r.loc))) continue;
    if (!r.month || r.month < rangeM0 || r.month > rangeM1) continue;
    if (!(r.appSales > 0) || !(r.appPctSales > 0)) continue;
    digAppSum += r.appSales;
    digTotSum += r.appSales / r.appPctSales;
  }
  const digitalAppPct = digTotSum > 0 ? digAppSum / digTotSum : null;
  // Scope-average targets from each store's DEFAULT_TARGETS (KVS pace + healthy usage).
  // Read the EFFECTIVE target: the uploaded yearly-targets file lands in ds.targets (e.g. the
  // "Overall Satisfaction B2B" → tOsatB2B), while static DEFAULT_TARGETS only carries the seeded
  // ones (tKvst/tKvsu). Prefer ds.targets so yearly-file targets (OSAT B2B) actually land.
  const tgtAvg = (field) => {
    const vals = (locs || []).map(l => {
      const u = unpad(l);
      const t = (ds && ds.targets && ds.targets[u]) || DEFAULT_TARGETS[u] || {};
      return t[field];
    }).filter(v => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  return {
    gcVsLY: gcv?.pct ?? null,
    // Voice OSAT = the "5"-rated share only (owner: rated 5 is all that counts), NOT Top-2-Box.
    osat: meanField('osat5'),
    // OSAT B2B = the "1"-rated share (worst box) — lower is better. Replaces the old Accuracy-B2B.
    osatB2B: meanField('osat1'),
    accB2B: meanField('accuracyB2B'),   // kept for any legacy reference
    kvsPerGc: metricRate(ds, locs, range, 'kvst'),          // KVS Time per GC (seconds) — dispatch #221, kind:'ratio'
    kvsHealthy: metricAvg(ds, locs, range, 'kvsHealthy'),   // KVS Healthy Usage (0–1 fraction) — Daily Glimpse
    kvsTimeTarget: tgtAvg('tKvst'),
    kvsHealthyTarget: tgtAvg('tKvsu'),
    osatTarget: tgtAvg('tOsat'),         // "VOICE OSAT PACE" from the yearly-targets file (5★ goal)
    osatB2BTarget: tgtAvg('tOsatB2B'),   // "Overall Satisfaction B2B" from the yearly-targets file
    digitalAppPct,                       // dollar-weighted Digital App % of Sales (actual)
    digitalAppPctTarget: tgtAvg('tDigAppPct'), // "Digital App Percent of Sales" from the yearly-targets file
    projSales: hasProj ? projSales : null,
    smgMonth: bestKey >= 0 ? `${bestY}-${String(bestM).padStart(2, '0')}` : null,
  };
}

// Scheduling / VLH band for the Above-Store One-Pager (Notes 47 — the one panel with
// no metric-source key; sourced straight from ds.schedRows / LifeLenz). Reuses the
// reconciled computeScheduleRollup so Scheduled-vs-Forecast hours, Schd TPMH and the
// Fixed/Floor/Combined shares match the Scheduling panel exactly. All ratios-of-
// aggregates — never an average of daily %s. Returns null when the scope has no
// schedule rows in the window (the LifeLenz sync may not cover a past `last-month`).
export function buildScheduleActuals(ds, locs, range) {
  const band = computeScheduleRollup((ds && ds.schedRows) || [], locs, range);
  if (!band) return null;
  // VLH (Variable Labor Hours) — the third component of scheduled hours alongside Fixed/Floor
  // (schedHrsOf = schVLH + schFixHrs + schFloor in schedule-summary.js); derived here since
  // rollup() tracks fixHrs/floorHrs/schedHrs but not VLH separately (Notes 53).
  const vlhHrs = band.schedHrs - (band.fixHrs || 0) - (band.floorHrs || 0);
  return {
    schedHrs: band.schedHrs,
    fcstHrs: band.fcstHrs,
    hrsDiff: band.hrsDiff,                       // + = over-scheduled vs forecast, − = under
    tpmh: band.tpmh,                             // scheduled transactions per man-hour
    // Scheduled Labor % (Total) — LifeLenz's own "Labor % Sales" band figure: dollar-weighted
    // scheduled labor cost ÷ forecasted sales for the period (NOT the same basis as Fixed/Floor
    // %, which are shares of total SCHEDULED HOURS — see below). Notes 53: highlight at top.
    // band.laborPct (schedule-summary.js's rollup()) is already on a PERCENT scale (24.50 means
    // 24.50%, per normLaborPct's 3-70 band) -- but every consumer in above-store-onepager.js
    // renders this through fmtV(v,'%'), which does (v*100).toFixed(2), expecting a 0-1 FRACTION
    // like every sibling field here (fixedPct/floorPct/vlhPct/combinedPct are all hrs-ratio
    // fractions). Divide back to a fraction here so the scale matches its renderer -- live
    // measured root cause of the "2397.15%" anomaly (23.9715% run through fmtV a second time).
    laborPctTotal: band.laborPct != null ? band.laborPct / 100 : null,
    vlhHrs,                                     // Variable Labor Hours (scheduled)
    vlhPct: band.schedHrs > 0 ? vlhHrs / band.schedHrs : null, // VLH ÷ total scheduled hrs
    fixedPct: band.fixedLaborPct,               // fixed hrs ÷ scheduled hrs (band 10–15%)
    floorPct: band.floorLaborPct,               // floor hrs ÷ scheduled hrs (band 10–15%)
    combinedPct: band.combinedFixedFloorPct,    // (fixed+floor) ÷ scheduled (cap ≤25%)
    nStores: band.nStores,
    // Owner-confirmed standards (echoed so the UI/print can flag in-band vs breach).
    segMin: FIXED_FLOOR_SEG_MIN, segMax: FIXED_FLOOR_SEG_MAX, combinedMax: FIXED_FLOOR_COMBINED_MAX,
  };
}

// Controls loss-prevention OUTLIERS for the Above-Store One-Pager (Notes 47 v2 — the
// "who and when" behind the Controls scope averages). Sourced through metricSeries
// (auto-first per day), NEVER a raw ctrlRows filter, so it obeys the standing data-
// sourcing rule. For each controls metric it returns the scope average + the worst
// individual store-days:
//   cashOSPct — ranked by ABSOLUTE deviation from 0 (a big over AND a big short are both
//               exposure); the signed value is kept so the UI shows over(+)/short(−).
//   tRedAPct / discPct — ranked HIGH (more = worse).
// Returns { <key>: { avg, n, outliers: [{loc, date, val}] } }, up to topN worst days each.
// Days that are clean (0 / non-positive for the "high" metrics) are excluded so the list
// only ever surfaces genuine offenders, not filler.
const CONTROLS_OUTLIER_METRICS = [
  { key: 'cashOSPct', dir: 'abs' },
  { key: 'tRedAPct',  dir: 'high' },
  { key: 'discPct',   dir: 'high' },
];
export function buildControlsOutliers(ds, locs, range, topN = 3) {
  const out = {};
  for (const { key, dir } of CONTROLS_OUTLIER_METRICS) {
    const pts = [];
    for (const loc of (locs || [])) {
      const s = metricSeries(ds, loc, range, key);
      for (const dk in s) pts.push({ loc: unpad(loc), date: dk, val: s[dk] });
    }
    const n = pts.length;
    const avg = n ? pts.reduce((a, p) => a + p.val, 0) / n : null;
    const sev = p => (dir === 'abs' ? Math.abs(p.val) : p.val);
    const outliers = pts
      .filter(p => (dir === 'abs' ? p.val !== 0 : p.val > 0))
      .sort((a, b) => sev(b) - sev(a))
      .slice(0, topN);
    out[key] = { avg, n, outliers };
  }
  return out;
}

// EOM count-completion rollup for the Above-Store One-Pager FOB depth (Notes 47 v2).
// Input = rows from loadEomCountStatus({period}) (persisted per-store count status:
// { loc, pctCounted, foodDone, condimentDone, lastActivityAt, ... }) scoped to `locs`.
// "Complete" = Food AND Condiment done (FOB_CLASSES — the classes that move FOB$; paper
// / non-product don't, and non-product isn't due until the next day). Returns:
//   { none:true }        — no status rows for the scope
//   { notStarted:true }  — rows exist but counting hasn't begun (mid-month → every store
//                          reads 0%; that's "not started", never "behind" — don't cry wolf)
//   { n, nDone, avgPct, behind:[{loc,pct}] } — started; behind = up to 6 lowest, incomplete
export function summarizeCountStatus(rows, locs) {
  const locSet = new Set((locs || []).map(unpad));
  const r = (rows || []).filter(x => locSet.has(unpad(x.loc)));
  if (!r.length) return { none: true };
  const started = r.some(x => (x.pctCounted || 0) > 0 || x.lastActivityAt);
  if (!started) return { notStarted: true };
  const done = x => x.foodDone && x.condimentDone;
  const nDone = r.filter(done).length;
  const avgPct = r.reduce((s, x) => s + (x.pctCounted || 0), 0) / r.length;
  const behind = r.filter(x => !done(x))
    .sort((a, b) => (a.pctCounted || 0) - (b.pctCounted || 0))
    .slice(0, 6)
    .map(x => ({ loc: unpad(x.loc), pct: x.pctCounted }));
  return { n: r.length, nDone, avgPct, behind };
}

// Scope-level headline KPIs for the page header grid (dollar-weighted where it matters).
export function buildCurrentState(ds, fobRows, locs, range) {
  const inputs = buildOnePagerInputs(ds, fobRows, locs, range);
  const totSales = inputs.reduce((s, i) => s + (i.netSales || 0), 0);
  // Canonical FOB% = Σ components ÷ Σ (fob rows' OWN prodSales base) — never the window
  // sales base (that would divide a fob-period numerator by a window denominator and
  // inflate the %, the FL-14.88% class of bug). Sourced straight from fobByRange.
  // fobByRange has no locs param -- it returns EVERY loc present in fobRows, so the result
  // must be filtered to THIS call's own `locs` before summing, same as every other metric
  // in this function already is (metricAvg/metricRate below both take `locs` directly).
  // Before this fix the header FOB% tile silently summed every store fobRows carried
  // (district-wide), so it never changed no matter which scope/supervisor/store was
  // selected on either One-Pager -- owner report 2026-08-27.
  const fobLocSet = new Set((locs || []).map(l => unpad(l)));
  const fobAgg = Object.entries(fobByRange(fobRows, range))
    .filter(([loc]) => fobLocSet.has(loc)).map(([, a]) => a);
  const totFob$ = fobAgg.reduce((s, a) => s + (a.fob$ || 0), 0);
  const totFobProd = fobAgg.reduce((s, a) => s + (a.prodSales || 0), 0);
  const tgt = (field) => {
    const vals = locs.map(l => (DEFAULT_TARGETS[unpad(l)] || {})[field]).filter(v => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  return [
    { key: 'sales',    label: 'Product Sales', actual: totSales, target: null, fmt: '$' },
    { key: 'fobPct',   label: 'FOB %',      actual: totFobProd ? totFob$ / totFobProd : null, target: tgt('tFOBTarget'), fmt: '%', lowerBetter: true },
    { key: 'laborPct', label: 'Labor %',    actual: metricAvg(ds, locs, range, 'laborPct'), target: tgt('tLabor'), fmt: '%', lowerBetter: true },
    // OEPE/R2P/TPPH use the true Σnum/Σden period rollup (dispatch #153), not a mean of daily
    // values — an in-progress "today" would otherwise blend in with the same weight as a
    // finished day and read as an artificially fast/high period figure.
    { key: 'oepe',     label: 'OEPE',       actual: metricRate(ds, locs, range, 'oepe'), target: tgt('tOepe'), fmt: 's', lowerBetter: true },
    // R2P + OEPE now derive from the cloud-fresh DAR (fc_ / dt_ timings) when a manual
    // Ops Report / Glimpse hasn't landed — so both populate current-day. TPPH derives from DAR hours.
    { key: 'r2p',      label: 'R2P',        actual: metricRate(ds, locs, range, 'r2p'), target: tgt('tR2p'), fmt: 's', lowerBetter: true },
    { key: 'tpph',     label: 'TPPH',       actual: metricRate(ds, locs, range, 'tpph'), target: tgt('tTpph'), fmt: 'n' },
  ];
}
