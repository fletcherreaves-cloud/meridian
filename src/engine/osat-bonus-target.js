// @ts-nocheck
// OSAT bonus target (card req-1797480000001). The 2027 yearly file's Voice OSAT cell reads "82%*":
// a two-part target. 82% is the standing bonus bar AND the store must also beat the business-unit
// (BU) average, so
//
//   effective OSAT target = max(bar, BU average OSAT for the same period)
//
// BU average = response-count-weighted OSAT across every store for that month, the SAME weighting
// SAGE's query_smg and the Guest Voice panel use (supabase/functions/sage-chat/smg-agg.js's
// weightedAvg: Sum(osat x n) / Sum(n), plain mean only when NO row has n; never an average of
// store averages). The actual graded against it is the 5-star share (osat5), the same field the
// review's Voice OSAT actual already uses, so target and actual are on one definition.
//
// When the BU average is not available the target falls back to the bar and says so:
//   * no FullScale rows for that month, or
//   * the signed-in user's data covers too few stores to be the business unit (RLS-scoped users
//     only receive their own stores' rows, so a "BU average" computed from them would be their own
//     store's number, which would then be graded against itself).

import { weightedAvg } from '../../supabase/functions/sage-chat/smg-agg.js';
import { activeStoreCount } from '../constants.js';

export const OSAT_BONUS_BAR = 0.82;
// The workbook column first carries the two-part target in the 2027 file. Earlier years keep the plain yearly value.
export const OSAT_BONUS_FROM_YEAR = 2027;
// Share of the active store roster that must have OSAT rows for the month before the figure counts as the BU average.
export const BU_MIN_COVERAGE = 0.75;

const unpad = (l) => String(parseInt(String(l == null ? '' : l), 10) || l || '');

// Response-weighted BU OSAT (5-star share) for one calendar month. Returns
// { value, stores, rosterCount, available, reason } where value is null unless available.
export function businessUnitOsat(smgRows, year, month, opts = {}) {
  const field = opts.field || 'osat5';
  const rows = [];
  const seen = new Set();
  for (const r of (smgRows || [])) {
    if (!r || Number(r.year) !== Number(year) || Number(r.month) !== Number(month)) continue;
    if (!(typeof r[field] === 'number' && isFinite(r[field]))) continue;
    const L = unpad(r.loc);
    if (seen.has(L)) continue;            // one row per store per month
    seen.add(L);
    rows.push(r);
  }
  const rosterCount = opts.rosterCount != null ? opts.rosterCount : activeStoreCount();
  const out = { value: null, stores: rows.length, rosterCount, available: false, reason: null, year: Number(year), month: Number(month) };
  if (!rows.length) { out.reason = 'no-survey-data'; return out; }
  if (rosterCount > 0 && rows.length / rosterCount < (opts.minCoverage != null ? opts.minCoverage : BU_MIN_COVERAGE)) {
    out.reason = 'partial-scope';         // fewer stores visible than a business unit
    return out;
  }
  const v = weightedAvg(rows, field);
  if (v == null) { out.reason = 'no-survey-data'; return out; }
  out.value = v; out.available = true;
  return out;
}

// The two-part target for one store-month. `yearlyBar` is the store's yearly OSAT value (tOsat, 0 to 1); the
// standing 82% bar is used when the yearly row has none. Returns the value plus everything the screen needs to say
// how it was built. Years before OSAT_BONUS_FROM_YEAR return the plain yearly value untouched (basis.rule 'plain').
export function effectiveOsatTarget({ year, month, yearlyBar, smgRows, rosterCount, minCoverage }) {
  if (!(Number(year) >= OSAT_BONUS_FROM_YEAR)) {
    return { value: yearlyBar != null ? yearlyBar : null, basis: { rule: 'plain', year: Number(year) } };
  }
  const bar = typeof yearlyBar === 'number' && isFinite(yearlyBar) && yearlyBar > 0 ? yearlyBar : OSAT_BONUS_BAR;
  const bu = businessUnitOsat(smgRows, year, month, { rosterCount, minCoverage });
  const buValue = bu.available ? bu.value : null;
  const useBu = buValue != null && buValue > bar;
  const value = useBu ? buValue : bar;
  return {
    value,
    basis: {
      rule: 'max-of-bar-and-bu', year: Number(year), month: Number(month),
      bar, bu: buValue, buStores: bu.stores, buRoster: bu.rosterCount,
      higher: useBu ? 'bu' : 'bar',
      buAvailable: bu.available, fallbackReason: bu.available ? null : bu.reason,
      value,
    },
  };
}

const pct1 = (v) => (v * 100).toFixed(1).replace(/\.0$/, '') + '%';

// The one line shown next to the target, e.g. "82% or BU avg 84.1%, whichever is higher".
export function osatTargetNote(basis) {
  if (!basis || basis.rule !== 'max-of-bar-and-bu') return null;
  if (!basis.buAvailable) {
    const why = basis.fallbackReason === 'partial-scope'
      ? `BU avg needs all stores (${basis.buStores} of ${basis.buRoster} visible)`
      : 'BU avg not available for this month';
    return `${pct1(basis.bar)} bar only: ${why}`;
  }
  return `${pct1(basis.bar)} or BU avg ${pct1(basis.bu)}, whichever is higher`;
}
