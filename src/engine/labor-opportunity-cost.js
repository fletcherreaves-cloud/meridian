// @ts-nocheck
// ── Labor Opportunity Cost report (Reports redesign Phase 5, 2026-10-16) ────────────────────
// The 15 labor fields Phase 1's catalog audit gave real registry labels to (otDollar,
// actVsNeed, oppCostDollar, actVsSched, actVsSchedOpp, spph, and more) are resolvable one at a
// time through the Custom Report Builder, but nobody has built the NARRATIVE version: "$X total
// was left on the table this period, broken into overstaffing vs. understaffing vs. OT" — the
// same say-the-number-and-the-decision treatment Visit Readiness already gets.
//
// The three $ fields below (otDollar, oppCostDollar, actVsSchedOpp) are PERIOD TOTALS — "how
// much did this cost us over the whole range" is the natural question for a $ figure this
// report is about, so each is summed across the range's own daily values via
// metricRowsForRange, not averaged. otDollar already carries aggregate:'sum' in the registry
// (metricValueForRange would sum it too); oppCostDollar/actVsSchedOpp don't (their registry
// entry is a signed per-day $ figure, used by the Scanner as a daily point, not a running
// total) — summing their real daily values ourselves for THIS report's purpose is the same
// arithmetic a aggregate:'sum' flag would produce, just applied where the registry's own
// convention doesn't already do it. The two hour-gap fields (actVsNeed, actVsSched) and spph
// stay as the registry's own period AVERAGE (metricValueForRange's default) — "average daily
// hours gap" and "average $/person-hour" are the natural period figures for a rate, not a sum
// of hours that would double-count the same staffing gap every day it persisted.
// ⚠️ oppCostDollar/avgRate/actVsSchedOpp/spph are all metric-source.js DERIVE-ONLY chains (no
// `srcs` of their own at all — confirmed by reading metric-source.js directly, same check that
// caught fobPct's identical shape in controls-food-cost-link.js). metricRowsForRange always
// resolves unscoped (scopeLoc=null) then filters by loc afterward, so for a pure-derive metric
// the ONLY way that unscoped resolution can discover which locs exist is `ds.storeIds` — the
// real app always populates it (App.js's rawStores()), but a test fixture that forgets it
// silently resolves these four metrics to nothing. Caught writing this report's own panel
// test; documented here so the next report built on this pattern doesn't lose the same hour.
import { metricValueForRange, metricRowsForRange, dailyRowsForMetrics } from './signal-registry.js';
import { STORE_NAMES } from '../constants.js';

function sumMetric(key, ds, loc, start, end) {
  const rows = metricRowsForRange(key, ds, { loc, start, end });
  return rows.length ? rows.reduce((s, r) => s + r.value, 0) : null;
}

// `signedBasis` names what a positive/negative value on this column actually means, for the
// view's arrow+tooltip treatment (owner-requested 2026-11-05: drop the bare "(signed)" suffix
// from the label — "a math/programming term, not something a GM or supervisor would parse" —
// and let a colored arrow + one-line tooltip carry that meaning instead). Two distinct bases
// here, not one: 'needed' columns (oppCostDollarTotal/actVsNeedAvgHrs) are signed vs the
// NEEDED-hours baseline (positive = overstaffed vs need); 'sched' columns
// (actVsSchedOppTotal/actVsSchedAvgHrs) are signed vs the SCHEDULE instead (positive = ran over
// the plan) — a real difference per this file's own header (planning accuracy vs execution
// accuracy), so one tooltip wording would misdescribe the other. null = not signed at all.
// tpphAvg added ahead of spphAvg (Panel Readiness triage Batch 1, 2026-12-13, owner note:
// "show TPPH ahead of SPPH") -- 'tpph' is an existing metric-source.js registry key (same
// srcs/derive chain schedule-summary.js/signals already read), so this is the same
// metricValueForRange period-average pattern spphAvg already uses, just a second rate column.
export const LABOR_OPP_COLUMNS = [
  { key: 'otDollarTotal', label: 'OT $ (Total)', unit: '$', signedBasis: null },
  { key: 'oppCostDollarTotal', label: 'Opportunity Cost $ (Total)', unit: '$', signedBasis: 'needed' },
  { key: 'actVsSchedOppTotal', label: 'Act-vs-Sched Opportunity $ (Total)', unit: '$', signedBasis: 'sched' },
  { key: 'actVsNeedAvgHrs', label: 'Act vs Needed Hrs (Avg/day)', unit: 'hrs', signedBasis: 'needed' },
  { key: 'actVsSchedAvgHrs', label: 'Act vs Sched Hrs (Avg/day)', unit: 'hrs', signedBasis: 'sched' },
  { key: 'tpphAvg', label: 'Trans/Person-Hr (Avg)', unit: 'rate', signedBasis: null },
  { key: 'spphAvg', label: 'Sales/Person-Hr (Avg)', unit: '$/hr', signedBasis: null },
];

export function buildLaborOpportunityCostReport(ds, { locs, range } = {}) {
  if (!range?.s || !range?.e) return [];
  const targetLocs = (locs && locs.length) ? locs : (ds?.storeIds || []);
  return targetLocs.map(loc => ({
    loc, name: STORE_NAMES[loc] || loc,
    otDollarTotal: metricValueForRange('otDollar', ds, { loc, start: range.s, end: range.e }),
    oppCostDollarTotal: sumMetric('oppCostDollar', ds, loc, range.s, range.e),
    actVsSchedOppTotal: sumMetric('actVsSchedOpp', ds, loc, range.s, range.e),
    actVsNeedAvgHrs: metricValueForRange('actVsNeed', ds, { loc, start: range.s, end: range.e }),
    actVsSchedAvgHrs: metricValueForRange('actVsSched', ds, { loc, start: range.s, end: range.e }),
    tpphAvg: metricValueForRange('tpph', ds, { loc, start: range.s, end: range.e }),
    spphAvg: metricValueForRange('spph', ds, { loc, start: range.s, end: range.e }),
  }));
}

// Raw underlying metric keys a daily drill-down reads directly (not the Total/Avg column
// keys above, which are this report's own per-row rollups) -- same keys sumMetric/
// metricValueForRange already resolve from, so the daily table and the period total can never
// disagree on where a number came from.
export const LABOR_OPP_DAILY_KEYS = ['otDollar', 'oppCostDollar', 'actVsSchedOpp', 'actVsNeed', 'actVsSched', 'tpph', 'spph'];

/** Drill-down: one row per day for a single store, each raw labor-opportunity metric's actual
 * daily value -- the real days behind this report's Totals/Averages, one click away. */
export function laborOpportunityCostDailyRows(ds, loc, range) {
  return dailyRowsForMetrics(ds, loc, range, LABOR_OPP_DAILY_KEYS);
}
