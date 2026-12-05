// @ts-nocheck
// Forecasting Command Center — Phase 2, "the exception rail"
// (memory/plan-forecasting-command-center-2026-11-04.md §4.1 and §6's "Phase 2: the exception
// rail, as its own small panel, reading Phase 1's flags — ships value before the full landing
// page exists"). Phase 1 (already shipped) ported the owner's own manual-workbook forecast
// models verbatim: owner-sales-forecast.js (Level + damped/capped Momentum + shrink-to-fleet,
// with a REVIEW flag on |raw momentum| > his own 5pt dial) and owner-labor-tpph-forecast.js
// (the L3M/L6W/LM/MTD recency blend, with a display-only trend arrow on his own slope dials).
//
// This module invents NO new forecasting math and NO new thresholds — it is a pure
// selection/union layer over those two engines' existing output, exactly the "reuse Phase 1's
// own exception-worthy signals" instruction this dispatch was given. "Exception," here, means
// precisely what the plan doc's §4.1 describes: a store whose CURRENT swing on comp%, labor%,
// or TPPH has crossed the owner's own workbook dial — the same REVIEW-flag concept his own
// `Sales Fcst Calc` tab computes by hand today, unified with the labor/TPPH trend-break signal
// his workbook's SLOPE() trend arrow already flags (that model has no separate REVIEW flag of
// its own — see finding-owner-sales-forecast-model-2026-11-04.md §2 — so "trend is up/down, not
// flat" IS its exception signal, the only one the model produces).
import { computeOwnerSalesForecast, OWNER_FORECAST_PARAMS } from './owner-sales-forecast.js';
import {
  computeLaborTpphForecast, LABOR_TREND_THRESHOLD, TPPH_TREND_THRESHOLD,
} from './owner-labor-tpph-forecast.js';

// Severity = how many multiples of the metric's OWN review/trend dial the current swing crosses
// — never a cross-metric comparison of raw units (comp-points vs. TPPH/hr are not the same
// scale), so sorting by this ratio is the only honest way to rank a mixed sales/labor/TPPH list
// by "how far past the line it already is."
function severityRatio(swing, threshold) {
  return threshold > 0 ? Math.abs(swing) / threshold : 0;
}

// One row's worth of plain-language decision text (CLAUDE.md's "say the number AND the
// decision" UI rule) — kept here, next to the data that produces it, rather than re-derived in
// the panel, so a future consumer (e.g. SAGE's exception awareness) gets the same wording.
function salesReason(direction, swingPts) {
  return direction === 'down'
    ? `Comp momentum swung ${Math.abs(swingPts).toFixed(1)}pts down over the last 2 weeks vs. the prior 4 — the model damps this, but the swing itself is worth a look before accepting its suggested target.`
    : `Comp momentum swung ${Math.abs(swingPts).toFixed(1)}pts up over the last 2 weeks vs. the prior 4 — the model damps this, but the swing itself is worth a look before accepting its suggested target.`;
}
function laborReason(direction, swingPts) {
  return direction === 'up'
    ? `Labor % trending UP (L3M→MTD swing ${swingPts.toFixed(1)}pts) — check staffing/scheduling before the model's blended suggestion locks in.`
    : `Labor % trending DOWN (L3M→MTD swing ${swingPts.toFixed(1)}pts) — confirm this is intentional efficiency, not an understaffed window, before accepting.`;
}
function tpphReason(direction, swingUnits) {
  return direction === 'down'
    ? `TPPH trending DOWN (L3M→MTD swing ${swingUnits.toFixed(2)}) — throughput is slipping; review before accepting the model's suggestion.`
    : `TPPH trending UP (L3M→MTD swing ${swingUnits.toFixed(2)}) — throughput improving; worth confirming it's sustainable before it becomes next month's baseline.`;
}

// Full unified exception list for one or more stores, as of `asOf` ("today" — a store's
// CURRENT swing, not a backtest). `targetYear`/`targetMonth` default to asOf's own calendar
// month, since the exception rail is about the period currently being forecast/reviewed, same
// as the Monthly Targets editor's own default period.
//
// Returns { asOf, targetYear, targetMonth, exceptions: [ {
//   loc, metric: 'sales'|'laborPct'|'tpph', metricLabel, value, valueKind: 'pct'|'tpph',
//   swing, swingKind: 'pct'|'tpph', direction: 'up'|'down', severity, reason,
// } ] }, sorted by `severity` descending (most-over-its-own-dial first). A store that the
// underlying model can't yet compute (not enough history) simply produces no row for that
// metric — never a fabricated flag standing in for "we don't know yet," same guard both Phase 1
// engines already use.
export function computeForecastExceptions(ds, locs, asOf = new Date()) {
  const targetYear = asOf.getFullYear();
  const targetMonth = asOf.getMonth() + 1;
  const list = Array.isArray(locs) ? locs : [locs];

  const salesForecasts = computeOwnerSalesForecast(ds, list, targetYear, targetMonth, asOf) || {};
  const laborTpphForecasts = computeLaborTpphForecast(ds, list, asOf) || {};

  const exceptions = [];
  for (const loc of list) {
    const sf = salesForecasts[loc];
    if (sf && sf.reviewFlag && typeof sf.rawMomentum === 'number') {
      const swingPts = sf.rawMomentum * 100;
      const direction = sf.rawMomentum < 0 ? 'down' : 'up';
      exceptions.push({
        loc, metric: 'sales', metricLabel: 'Sales comp %',
        value: sf.forecastComp, valueKind: 'pct',
        swing: swingPts, swingKind: 'pct', direction,
        severity: severityRatio(sf.rawMomentum, OWNER_FORECAST_PARAMS.reviewFlagThreshold),
        reason: salesReason(direction, swingPts),
      });
    }

    const lt = laborTpphForecasts[loc];
    const labor = lt?.laborPct;
    if (labor && (labor.trend === 'up' || labor.trend === 'down') &&
        typeof labor.windows?.mtd === 'number' && typeof labor.windows?.l3m === 'number') {
      const swingPts = (labor.windows.mtd - labor.windows.l3m) * 100;
      exceptions.push({
        loc, metric: 'laborPct', metricLabel: 'Labor %',
        value: labor.value, valueKind: 'pct',
        swing: swingPts, swingKind: 'pct', direction: labor.trend,
        severity: severityRatio(labor.windows.mtd - labor.windows.l3m, LABOR_TREND_THRESHOLD),
        reason: laborReason(labor.trend, swingPts),
      });
    }

    const tpph = lt?.tpph;
    if (tpph && (tpph.trend === 'up' || tpph.trend === 'down') &&
        typeof tpph.windows?.mtd === 'number' && typeof tpph.windows?.l3m === 'number') {
      const swingUnits = tpph.windows.mtd - tpph.windows.l3m;
      exceptions.push({
        loc, metric: 'tpph', metricLabel: 'TPPH',
        value: tpph.value, valueKind: 'tpph',
        swing: swingUnits, swingKind: 'tpph', direction: tpph.trend,
        severity: severityRatio(swingUnits, TPPH_TREND_THRESHOLD),
        reason: tpphReason(tpph.trend, swingUnits),
      });
    }
  }

  exceptions.sort((a, b) => b.severity - a.severity);
  return { asOf, targetYear, targetMonth, exceptions };
}
