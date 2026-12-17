// @ts-nocheck
// Targets chosen by the date being graded, never by "whichever key sorts last".
//
// Card req-1797474900006. App.js used to pick the monthly tier with a
// reverse text sort of the saved keys -- a TEXT sort, so "2026-9" beat "2026-12" -- and the
// yearly tier the same way. Fletcher also uploads next month early, so even a correct numeric
// sort would have layered January over every December screen. The selection is now keyed to the
// 4am business day of the date being graded (businessDate in utils/date.js, never re-derived).
//
// NOT the full resolver (card 3). This is only: (1) which monthly bucket / which yearly bucket
// belongs to a date, (2) a merge that keeps monthly, yearly and bonus values under separate
// names so one tier can never overwrite another's value, and (3) the label for the screen.
//
// Separately-named fields on the merged object (Briggs, card ...007, please match):
//   yearly  : yearlyTpph, yearlyLabor, yearlyFOBTarget  (+ reserved: yearlyBonusLabor,
//             yearlyBonusFOB, yearlyBonusOepe -- filled from the yearly row's own
//             tBonusLabor/tBonusFOB/tBonusOepe once Briggs's parser emits them)
//   monthly : monthlyTpph, monthlyCombinedLabor (the monthly sheet's "Combined Labor %"),
//             monthlyCrewLabor, monthlyBonusLabor, monthlyFOBTarget
// The flat legacy fields (tTpph, tLabor, tFOBTarget...) keep resolving monthly-over-yearly so
// every existing consumer still gets a value, but the YEARLY value is always readable from its
// own field, and `tLabor` is no longer the only place the two labor meanings live.

import { businessDate } from '../utils/date.js';
import { indexTargetOverrides, resolveOverrideWithSource } from './target-overrides.js';

// 'YYYY-MM-DD' -> {year, month} (month NOT padded -- matches monthly_targets keys '2026-12').
export function ymdParts(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{1,2})/);
  if (!m) return null;
  return { year: +m[1], month: +m[2] };
}

export function monthKeyForDate(ymd) {
  const p = ymdParts(ymd);
  return p ? `${p.year}-${p.month}` : null;
}

// Business day of "now" (4am cutover), as 'YYYY-MM-DD'.
export function targetsDateNow(now = new Date()) {
  return businessDate(now);
}

// Monthly bucket for a date: only the exact month, or null (caller falls back to yearly).
export function pickMonthlyBucket(allMonthly, ymd) {
  const key = monthKeyForDate(ymd);
  if (!key || !allMonthly) return { key, bucket: null };
  const b = allMonthly[key];
  return { key, bucket: b && Object.keys(b).length ? b : null };
}

// Yearly bucket for a date: only the exact year, or null.
export function pickYearlyBucket(allYearly, ymd) {
  const p = ymdParts(ymd);
  if (!p || !allYearly) return { year: p && p.year, bucket: null };
  const b = allYearly[p.year];
  return { year: p.year, bucket: b && Object.keys(b).length ? b : null };
}

// Loader reducer for ds (App.js _stMonthlyTargets). Replaces the old newest-key pick.
// ds.monthlyTargets is now the bucket for the date's month only; entries carried over from the
// device cache survive only if stamped with that same month (a stale other-month snapshot must
// not ride along). Cloud bucket wins per store (#156 precedence kept).
export function applyLoadedMonthlyTargets(prev, all, ymd) {
  if (!prev) return prev;
  const { key, bucket } = pickMonthlyBucket(all, ymd);
  const p = ymdParts(ymd);
  const kept = {};
  for (const [loc, t] of Object.entries(prev.monthlyTargets || {})) {
    if (t && t._year === p.year && t._month === p.month) kept[loc] = t;
  }
  const stamped = {};
  for (const [loc, t] of Object.entries(bucket || {})) stamped[loc] = { ...t, _year: p.year, _month: p.month };
  return {
    ...prev,
    allMonthlyTargets: all,
    monthlyTargets: { ...kept, ...stamped },
    monthlyTargetsSelection: { key, year: p.year, month: p.month, source: bucket ? 'monthly' : 'yearly-fallback' },
  };
}

// Loader reducer for ds (App.js _stYearlyTargets). prev.targets (a workbook parsed this session)
// still wins over the cloud value for the same store/field, as before -- but the cloud base is the
// date's YEAR, not the newest year.
export function applyLoadedYearlyTargets(prev, allY, ymd) {
  if (!prev) return prev;
  const { year, bucket } = pickYearlyBucket(allY, ymd);
  return {
    ...prev,
    allYearlyTargets: allY,
    targets: { ...(bucket || {}), ...prev.targets },
    targetsYear: year,
  };
}

// The yearly tier for one store on one date. Once the cloud index (allYearlyTargets) exists it is
// authoritative by year; ds.targets (flat) is the session/legacy layer, honored when it belongs
// to the same year (targetsYear) or when no cloud index has loaded yet.
export function yearlyForLoc(ds, loc, year) {
  const L = String(loc);
  const idx = ds && ds.allYearlyTargets;
  const hasIdx = idx && Object.keys(idx).length > 0;
  const fromCloud = (hasIdx && idx[year] && idx[year][L]) || null;
  const flat = (ds && ds.targets && ds.targets[L]) || null;
  const flatOK = flat && (!hasIdx || ds.targetsYear == null || ds.targetsYear === year);
  if (!fromCloud && !flatOK) return null;
  return { ...(fromCloud || {}), ...(flatOK ? flat : {}) };
}

// The monthly tier for one store on one date: exact month from the cloud index, or a locally
// parsed snapshot stamped with that same month (an unstamped snapshot only counts when no cloud
// index has loaded, i.e. legacy cache-only state).
export function monthlyForLoc(ds, loc, year, month) {
  const L = String(loc);
  const all = ds && ds.allMonthlyTargets;
  const hasIdx = all && Object.keys(all).length > 0;
  const fromAll = (hasIdx && all[`${year}-${month}`] && all[`${year}-${month}`][L]) || null;
  const snap = (ds && ds.monthlyTargets && ds.monthlyTargets[L]) || null;
  const snapOK = snap && (snap._year != null ? (snap._year === year && snap._month === month) : !hasIdx);
  if (!fromAll && !snapOK) return null;
  return { ...(fromAll || {}), ...(snapOK ? snap : {}) };
}

// Build the namespaced fields (see header) without touching flat fields.
function namespaced(yearly, monthly) {
  const o = {};
  if (yearly) {
    if (yearly.tTpph != null) o.yearlyTpph = yearly.tTpph;
    if (yearly.tLabor != null) o.yearlyLabor = yearly.tLabor;
    if (yearly.tFOBTarget != null) o.yearlyFOBTarget = yearly.tFOBTarget;
    // Reserved for Briggs's bonus columns (card ...007). Read from the yearly row only.
    if (yearly.tBonusLabor != null) o.yearlyBonusLabor = yearly.tBonusLabor;
    if (yearly.tBonusFOB != null) o.yearlyBonusFOB = yearly.tBonusFOB;
    if (yearly.tBonusOepe != null) o.yearlyBonusOepe = yearly.tBonusOepe;
  }
  if (monthly) {
    if (monthly.tTpph != null) o.monthlyTpph = monthly.tTpph;
    if (monthly.tLabor != null) o.monthlyCombinedLabor = monthly.tLabor;
    if (monthly.tCrewLabor != null) o.monthlyCrewLabor = monthly.tCrewLabor;
    if (monthly.tBonusLabor != null) o.monthlyBonusLabor = monthly.tBonusLabor;
    if (monthly.tFOBTarget != null) o.monthlyFOBTarget = monthly.tFOBTarget;
  }
  return o;
}

// Merge DEFAULT < yearly(year of date) < monthly(month of date) for one store, plus the
// separately-named tier fields and a basis label. Overrides (user/v2/targetOverrides) are
// layered by the caller exactly as before.
// Flat legacy fields stay monthly-over-yearly; the yearly and bonus values are ALSO always
// readable from their own yearly* fields, which no monthly upload can write.
// OEPE windows (card req-1797474900009, owner rule D7). The flat `tOepe` is graded by every legacy screen against a
// TOTAL-DAY actual (p.oepe). From this date the yearly sheet's `tOepe` ("OEPE w/o Parked (3 peaks)") is a 3-peak
// target, so the flat field is re-pointed at the yearly TOTAL-DAY target (`tOepeDay`) and the 3-peak value stays
// readable as `tOepe3Peaks`. Per-peak fields (tOepePk1..3) are untouched. Earlier dates are byte-identical.
export const OEPE_WINDOW_TARGETS_FROM = '2027-01-01';

// flat field -> its yearly total-day column.
export const TOTAL_DAY_FLAT = [['tOepe', 'tOepeDay'], ['tKvst', 'tKvstDay'], ['tPark', 'tParkDay'], ['tR2p', 'tR2pDay'], ['tKvsu', 'tKvsuDay']];

// The seven Daily-tab targets the 2027 yearly file has no column for. An ACCEPTED Smart Targets proposal (or a hand-set
// Targets editor value) is a scoped target_overrides row for the month viewed; from 2027 the flat merged object serves it, so
// every screen that grades these (store dashboard, cockpit, At a Glance, Daily Review) reads the same number the Daily tab
// of Targets vs Actual does. No accepted row for that month = the built-in value, exactly as before.
export const GAP_TARGET_FIELDS = ['tAvgCheck', 'tRedAPct', 'tRedBPct', 'tPosOverPct', 'tCashOSPct', 'tDrawer', 'tPromoPct'];

export function mergeTargetsForDate(ds, loc, ymd, defaults = {}) {
  const p = ymdParts(ymd);
  if (!p) return { ...defaults };
  const yearly = yearlyForLoc(ds, loc, p.year);
  const monthly = monthlyForLoc(ds, loc, p.year, p.month);
  const flat = { ...defaults, ...(yearly || {}), ...(monthly || {}) };
  // The same rule for the other four speed targets the 2027 sheet carries a total-day column for (owner ask 2026-12-17,
  // "2027 targets reflected in the app"): the flat tKvst / tPark / tR2p / tKvsu are graded by every legacy screen against a
  // whole-day actual, so from 2027 they read the total-day column and keep the 3-peak value as t<Name>3Peaks. A row counts
  // as a 2027-layout row when it carries any total-day key (a loaded blank cell is stripped to absent, so one filled
  // total-day cell is the marker); then a blank total-day cell is null, never the 3-peak value and never a default.
  if (yearly && String(ymd) >= OEPE_WINDOW_TARGETS_FROM && TOTAL_DAY_FLAT.some(([, day]) => day in yearly)) {
    for (const [field, day] of TOTAL_DAY_FLAT) {
      flat[field + '3Peaks'] = yearly[field] == null ? null : yearly[field];
      flat[field] = yearly[day] == null ? null : yearly[day];
    }
  }
  if (String(ymd) >= OEPE_WINDOW_TARGETS_FROM && ds && ds.targetOverrides) {
    const idx = Array.isArray(ds.targetOverrides) ? indexTargetOverrides(ds.targetOverrides) : ds.targetOverrides;
    for (const f of GAP_TARGET_FIELDS) {
      const r = resolveOverrideWithSource(idx, f, String(parseInt(String(loc), 10) || loc), { year: p.year, month: p.month });
      if (r.value != null && Number.isFinite(Number(r.value))) flat[f] = Number(r.value);
    }
  }
  return {
    ...flat,
    ...namespaced(yearly, monthly),
    _targetBasis: {
      ymd,
      monthKey: `${p.year}-${p.month}`,
      monthly: monthly ? 'monthly' : (yearly ? 'yearly-fallback' : 'default-fallback'),
      yearlyYear: yearly ? p.year : null,
    },
  };
}

export function targetBasisLabel(basis) {
  if (!basis) return '';
  const [y, m] = String(basis.monthKey).split('-');
  const mon = new Date(+y, +m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (basis.monthly === 'monthly') return `${mon} monthly targets`;
  if (basis.monthly === 'yearly-fallback') return `No ${mon} monthly upload, using ${basis.yearlyYear} yearly targets`;
  return `No ${mon} monthly or ${y} yearly upload, using built-in defaults`;
}
