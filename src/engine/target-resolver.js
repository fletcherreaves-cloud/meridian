// @ts-nocheck
// One target resolver for every screen (card req-1797474900003, phase 1).
//
//   resolveTarget(loc, date, metric, lens, data, opts)
//
// Pure function over rows the caller already loaded, so it is testable without Supabase:
//   data.yearly    { [year]: { [loc]: row } }          (ds.allYearlyTargets / loadAllYearlyTargets)
//   data.monthly   { 'YYYY-M': { [loc]: row } }        (ds.allMonthlyTargets, month NOT padded)
//   data.overrides rows from target_overrides, or the output of indexTargetOverrides (ds.targetOverrides)
// Rows use the loaders' field names (tOepePk1, tBonusLabor, tCrewLabor, ...); null and absent are the same.
//
// Rules this encodes (owner decisions D7, 2026-12-17, and the card):
//   * The month is the month of the DATE VIEWED (businessDate's YYYY-MM-DD, never "newest upload").
//   * Every target is valid for its own purpose and none replaces another. A lens names which target a
//     caller wants: 'plan' (monthly sheet), 'bonus' (yearly bonus fields), 'peak' (yearly per-peak and
//     3-peak), 'day' (yearly total-day), 'yearly' (the annual-cadence yearly fields: sales, delivery, ...).
//     There is NO fallback from one lens to another. A missing target is null.
//   * Bonus labor / bonus FOB / bonus OEPE come from the YEARLY row only. A monthly bonus value that
//     differs from the yearly one is reported in `flags`, never used.
//   * A blank target stays null (never 0, never DEFAULT_TARGETS). Stores 43380 / 43701 have no
//     McDelivery targets on purpose.
//   * Overrides (target_overrides, store > patch > state > company) win over the sheet value for the
//     field the lens reads, but ONLY the override set for the month of the date viewed (card
//     req-1797474900011) and NEVER for the 'bonus' lens or any bonus field. `override` on the result
//     names the one that applied (the shared marker reads it).
//   * DEFAULT_TARGETS is not consulted unless the caller passes opts.defaults, and then only for the
//     'plan' lens (the monthly-sheet gap-filler the old merge chain always was).
//
// Metric ids: laborPct, fobPct, tpph, sales, guests, oepe, r2p, kvst, kvsu, park (+ yearly-lens ids below).
// Peak metrics take a suffix: 'oepe.pk1' | 'oepe.pk2' | 'oepe.pk3' (7-9am / 11am-2pm / 5-7pm); bare 'oepe'
// on the 'peak' lens is the 3-peak combination.

import { ymdParts } from './targets-by-date.js';
import { indexTargetOverrides, resolveOverrideWithSource, overrideInfo, isBonusTargetField } from './target-overrides.js';

export const TEMPORARY_FALLBACK_NOTE = 'Temporary: shown until that month\'s monthly targets are loaded.';

export const TARGET_LENSES = ['plan', 'bonus', 'peak', 'day', 'yearly'];

const PEAK_KINDS = { oepe: 'Oepe', r2p: 'R2p', kvst: 'Kvst', kvsu: 'Kvsu', park: 'Park' };

// metric -> lens -> spec. monthly/yearly are field names in the row of that tier.
//   monthlyFallbackYearly: the SAME target at the yearly cadence, used only when the month has no monthly value.
//   compareMonthly: monthly field the bonus lens checks for disagreement (flag only, never used).
const METRICS = {
  // 'plan' = the MONTHLY crew-labor target (what the Monthly tab grades; the default). 'yearly' = the yearly sheet's
  // 'labor' column (tLabor), a separate target; screens that offer the labor toggle read it on request. No fallback
  // between the two (card req-1797474900003, owner: "a toggle to see it vs both ways").
  laborPct: { plan: { monthly: 'tCrewLabor' }, yearly: { yearly: 'tLabor' }, bonus: { yearly: 'tBonusLabor', compareMonthly: 'tBonusLabor' } },
  fobPct:   { plan: { monthly: 'tFOBTarget', monthlyFallbackYearly: 'tFOBTarget' }, bonus: { yearly: 'tBonusFOB', compareMonthly: 'tFOBBonusBase' } },
  tpph:     { plan: { monthly: 'tTpph', monthlyFallbackYearly: 'tTpph' } },
  sales:    { plan: { monthly: 'tProdSales' }, yearly: { yearly: 'tYearSales' } },
  guests:   { yearly: { yearly: 'tYearGuests' } },
  oepe:     { bonus: { yearly: 'tBonusOepe' } },
  // Monthly-sheet food-cost lines (Smart Targets' planned-month Official column). Plan lens only, no yearly fallback:
  // a month with no uploaded value is null, never a built-in default.
  baseFoodPct:  { plan: { monthly: 'tFOBBase' } },
  paperCostPct: { plan: { monthly: 'tPaperCost' } },
  discCoupPct:  { plan: { monthly: 'tDiscCoupPct' } },
  compWaste:    { plan: { monthly: 'tCompWaste' } },
  rawWaste:     { plan: { monthly: 'tRawWaste' } },
  condiment:    { plan: { monthly: 'tCondiment' } },
  empFood:      { plan: { monthly: 'tEmpFood' } },
  statLoss:     { plan: { monthly: 'tStatLoss' } },
  unexDiff:     { plan: { monthly: 'tUnex' } },
  // Annual-cadence yearly fields (no monthly or peak meaning).
  osat:         { yearly: { yearly: 'tOsat' } },
  osatB2b:      { yearly: { yearly: 'tOsatB2B' } },
  ead:          { yearly: { yearly: 'tVoiceEAD' } },
  contacts1800: { yearly: { yearly: 't1800Contacts' } },
  digAppPct:    { yearly: { yearly: 'tDigAppPct' } },
  digAppGcrd:   { yearly: { yearly: 'tDigAppGCRD' } },
  mcdGcrd:      { yearly: { yearly: 'tMcdGCRD' } },
  mcdWait:      { yearly: { yearly: 'tMcdWait' } },
  mcdStars:     { yearly: { yearly: 'tMcdStars' } },
  headcount:    { yearly: { yearly: 'tHeadcount' } },
  // Daily-tab metrics the yearly file has no column for (card req-1797474900003, follow-up A). 'day' lens, same as the
  // total-day speeds, so the Daily tab reads them one way. The sheet value is null today; what serves is the store's
  // accepted Smart Targets override for the month viewed (src/engine/gap-targets.js). A future yearly column would flow
  // through here unchanged.
  avgCheck:     { day: { yearly: 'tAvgCheck' } },
  tRedAPct:     { day: { yearly: 'tRedAPct' } },
  tRedBPct:     { day: { yearly: 'tRedBPct' } },
  posOverPct:   { day: { yearly: 'tPosOverPct' } },
  cashOSPct:    { day: { yearly: 'tCashOSPct' } },
  drawerOpens:  { day: { yearly: 'tDrawer' } },
  promoPct:     { day: { yearly: 'tPromoPct' } },
};
for (const [m, base] of Object.entries(PEAK_KINDS)) {
  METRICS[m] = METRICS[m] || {};
  METRICS[m].peak = { yearly: 't' + base, peaks: { pk1: 't' + base + 'Pk1', pk2: 't' + base + 'Pk2', pk3: 't' + base + 'Pk3' } };
  METRICS[m].day = { yearly: 't' + base + 'Day' };
}

export const RESOLVER_METRICS = Object.keys(METRICS);
export function resolverLensesFor(metric) {
  const base = String(metric || '').split('.')[0];
  return METRICS[base] ? Object.keys(METRICS[base]) : [];
}

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const normLoc = (l) => String(parseInt(String(l == null ? '' : l).replace(/\D/g, ''), 10) || '');
const SAME = (a, b) => Math.abs(a - b) <= 1e-9 + 1e-6 * Math.max(Math.abs(a), Math.abs(b));

function rowOf(bucketIdx, key, L) {
  const b = bucketIdx && bucketIdx[key];
  if (!b) return null;
  return b[L] || b[String(L).padStart(7, '0')] || null;
}

function overridesIndex(o) {
  if (!o) return null;
  if (Array.isArray(o)) return indexTargetOverrides(o);
  return o;
}

// Monthly bonus values that disagree with the yearly bonus value, for every month of that year on file.
function bonusFlags(spec, yearlyVal, monthly, year, L, viewedMonth) {
  const flags = [];
  if (!spec.compareMonthly || !monthly) return flags;
  for (let m = 1; m <= 12; m++) {
    const mv = num((rowOf(monthly, `${year}-${m}`, L) || {})[spec.compareMonthly]);
    if (mv == null) continue;
    if (yearlyVal == null) {
      flags.push({ code: 'monthly-bonus-ignored', month: `${year}-${m}`, viewed: m === viewedMonth, monthly: mv, yearly: null, note: 'No yearly bonus value on file; the monthly value is not used.' });
    } else if (!SAME(mv, yearlyVal)) {
      flags.push({ code: 'monthly-bonus-differs', month: `${year}-${m}`, viewed: m === viewedMonth, monthly: mv, yearly: yearlyVal, note: 'Monthly bonus differs from the yearly bonus; the yearly value is used.' });
    }
  }
  return flags;
}

export function resolveTarget(loc, date, metric, lens, data, opts = {}) {
  const L = normLoc(loc);
  const lensKey = String(lens || '').toLowerCase();
  const [metricId, peakKey] = String(metric || '').split('.');
  const out = { loc: L, date, metric, lens: lensKey, value: null, field: null, source: null, temporary: false, temporaryNote: null, flags: [], override: null, basis: { monthKey: null, year: null, monthlyRow: false, yearlyRow: false } };
  const p = ymdParts(date);
  const spec = METRICS[metricId] && METRICS[metricId][lensKey];
  if (!p || !L || !spec) { out.flags.push({ code: 'unknown-metric-or-lens' }); return out; }
  const d = data || {};
  const monthKey = `${p.year}-${p.month}`;
  const yRow = rowOf(d.yearly, p.year, L);
  const mRow = rowOf(d.monthly, monthKey, L);
  out.basis = { monthKey, year: p.year, monthlyRow: !!mRow, yearlyRow: !!yRow };

  let field = null, val = null, source = null;
  if (lensKey === 'plan') {
    field = spec.monthly;
    val = num(mRow && mRow[field]);
    if (val != null) source = 'monthly';
    else {
      const fb = spec.monthlyFallbackYearly;
      const yv = fb ? num(yRow && yRow[fb]) : null;
      if (yv != null) { val = yv; field = fb; source = 'yearly-fallback'; out.flags.push({ code: 'monthly-missing-used-yearly', month: monthKey }); }
      else if (opts.defaults) {
        const dv = num((opts.defaults[L] || {})[spec.monthly]);
        if (dv != null) { val = dv; source = 'default'; }
      }
    }
  } else {
    field = spec.peaks ? (peakKey ? spec.peaks[peakKey] : spec.yearly) : spec.yearly;
    if (!field) { out.flags.push({ code: 'unknown-peak', peak: peakKey }); return out; }
    val = num(yRow && yRow[field]);
    if (val != null) source = 'yearly';
    if (lensKey === 'bonus') out.flags.push(...bonusFlags(spec, val, d.monthly, p.year, L, p.month));
  }
  out.field = field;

  // Bonus targets are never overridable (lens or field name); the override must be for THIS month.
  const ov = lensKey === 'bonus' || isBonusTargetField(field)
    ? { value: null }
    : resolveOverrideWithSource(overridesIndex(d.overrides), field, L, { year: p.year, month: p.month });
  if (ov.value != null && num(ov.value) != null) {
    out.flags.push({ code: 'override-applied', scope: ov.source, sheetValue: val });
    out.override = overrideInfo(ov, val);
    val = num(ov.value); source = 'override:' + ov.source;
  }
  out.value = val;
  out.source = source;
  // The UI reads this flag, never the label text. A value that came from the yearly fallback is temporary: it is shown
  // only until that month's monthly targets are loaded, and the flag is false again the moment a monthly value exists.
  // (A scoped override replaces the value and the source, so an overridden value is not marked temporary.)
  out.temporary = source === 'yearly-fallback';
  if (out.temporary) out.temporaryNote = TEMPORARY_FALLBACK_NOTE;
  return out;
}

// Daily tab (Targets vs Actual) switch, owner decision D8 (2026-12-17). From this date the Daily tab
// grades against the yearly total-day targets; every earlier date keeps today's DEFAULT_TARGETS values.
export const DAILY_YEARLY_TARGETS_FROM = '2027-01-01';
// Daily-tab metric key -> resolver metric id (lens 'day'). The Daily metrics absent here (avgCheck, T-Red A/B,
// POS overring, Cash O/S, drawer opens, promo) have no yearly field; see DAILY_TAB_GAP_METRICS below.
export const DAILY_TAB_DAY_METRICS = { oepe: 'oepe', kvst: 'kvst', park: 'park', r2p: 'r2p', kvsHealthy: 'kvsu' };
// The Daily metrics that have NO yearly column (follow-up A). From DAILY_YEARLY_TARGETS_FROM they serve the store's accepted
// Smart Targets override for the month viewed; with none accepted they keep today's built-in value. Daily key -> resolver id.
export const DAILY_TAB_GAP_METRICS = { avgCheck: 'avgCheck', tRedAPct: 'tRedAPct', tRedBPct: 'tRedBPct', posOverPct: 'posOverPct', cashOSPct: 'cashOSPct', drawerOpens: 'drawerOpens', promoPct: 'promoPct' };
