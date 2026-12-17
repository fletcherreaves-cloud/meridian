// @ts-nocheck
// Smart Targets for the seven Daily-tab metrics the 2027 yearly file has no column for (card req-1797474900003,
// follow-up A): Avg Check, T-Red A %, T-Red B %, POS Overring %, Cash O/S %, Drawer Opens, Promo %.
//
// This is a PROPOSAL layer, in the same shape as the OEPE slice (smart-target-inputs.js): nothing here is official until
// the person who holds the official-targets gate accepts it. It adds no forecasting math. The standing verdict
// (simple trailing family beats the engineered models, the Smart number is the median of the three) is reused as is:
//
//   Window   T3M (91 days), T6W (42 days), T3W (21 days), all ending on the last CLOSED business day (4am cutover, never a
//            still-open day). Why these three: they are the family the 27-store backtest proved, and a short window
//            catches a store that has changed (a new GM, a new drawer policy) while the long one stops one bad week from
//            becoming the goal. The proposal is the MEDIAN of the three that have data (at least two, and at least
//            MIN_DAYS resolved days in the 91-day window), so no single window decides it.
//   Source   metric-source.js only (never raw rows). A rate is the dollar-weighted Σnumerator ÷ Σdenominator over the
//            window (metricRate), never a mean of daily percentages. Drawer Opens is a count per day (metricAvg).
//            Cash O/S is evaluateCashIntegrity's own figure (cash-integrity.js, settled-first); there is no second cash
//            computation here.
//   Peers    see buildStoreProfiles: same state AND same sales-volume band, widened to the band across states when a
//            state has too few stores. A store is flagged when its proposal sits well away from its peers' (flagGap).
//   Accept   buildGapOverrideRows turns accepted proposals into store-scope target_overrides rows for every month of the
//            year, the same table the resolver already reads, so the Daily tab serves them from Jan 1 2027.
//
// Direction and units match the Daily tab's own grading (DAILY_TARGET_METRICS in targets-vs-actual.js, decision D7):
// each target is graded against its own matching actual, in the same unit.

import { metricRate, metricAvg, metricSeries } from './metric-source.js';
import { evaluateCashIntegrity, cashIntegrityRange, CASH_OS_CRIT_THRESHOLD } from './cash-integrity.js';
import { DAILY_YEARLY_TARGETS_FROM } from './target-resolver.js';
import { scopeIdsForLoc, overridePeriodKey } from './target-overrides.js';
import { lastClosedBusinessDay } from '../utils/date.js';

export const GAP_TARGETS_YEAR = Number(DAILY_YEARLY_TARGETS_FROM.slice(0, 4));
export const GAP_WINDOWS = [
  { key: 't3m', days: 91, label: '3 months' },
  { key: 't6w', days: 42, label: '6 weeks' },
  { key: 't3w', days: 21, label: '3 weeks' },
];
export const GAP_MIN_DAYS = 14;          // resolved days needed in the 91-day window before a store gets a proposal
export const PEER_MIN = 3;               // fewer comparable peers than this and the store is shown without a peer comparison
export const FLAG_REL_GAP = 0.30;        // own proposal more than 30% from the peer median ...
//                                          ... AND outside the peers' own min-max range => "far from peers"
export const CASH_FLOOR = 0.001;         // Cash O/S target never tighter than 0.10% of sales (the old "<0.10%" green band)

// better: 'lower' | 'higher' (as the Daily tab grades). unit: 'pct' (a fraction), 'usd', 'count'.
// floorAbs: smallest denominator used for a relative gap, so a near-zero peer median cannot blow the ratio up.
// dec: decimals the accepted value is rounded to (a fraction of 6 places is 4 decimal places of a percent).
export const GAP_METRICS = [
  { key: 'avgCheck',    field: 'tAvgCheck',   label: 'Average Check',    unit: 'usd',   better: 'higher', kind: 'rate', floorAbs: 0.25,   dec: 2 },
  { key: 'tRedAPct',    field: 'tRedAPct',    label: 'T-Red A %',        unit: 'pct',   better: 'lower',  kind: 'rate', floorAbs: 0.0005, dec: 6 },
  { key: 'tRedBPct',    field: 'tRedBPct',    label: 'T-Red B %',        unit: 'pct',   better: 'lower',  kind: 'rate', floorAbs: 0.0005, dec: 6 },
  { key: 'posOverPct',  field: 'tPosOverPct', label: 'POS Overring %',   unit: 'pct',   better: 'lower',  kind: 'rate', floorAbs: 0.0005, dec: 6 },
  { key: 'cashOSPct',   field: 'tCashOSPct',  label: 'Cash O/S %',       unit: 'pct',   better: 'lower',  kind: 'cash', floorAbs: 0.0005, dec: 6, gradeAbs: true },
  { key: 'drawerOpens', field: 'tDrawer',     label: 'Drawer Opens',     unit: 'count', better: 'lower',  kind: 'mean', floorAbs: 5,      dec: 0 },
  { key: 'promoPct',    field: 'tPromoPct',   label: 'Promo %',          unit: 'pct',   better: 'lower',  kind: 'rate', floorAbs: 0.001,  dec: 6 },
];
export const gapMetric = key => GAP_METRICS.find(m => m.key === key) || null;

const normLoc = l => String(parseInt(String(l == null ? '' : l).replace(/\D/g, ''), 10) || '');
const isNum = v => typeof v === 'number' && isFinite(v);
export function median(xs) {
  const v = (xs || []).filter(isNum).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const roundTo = (v, dec) => { const f = Math.pow(10, dec); return Math.round(v * f) / f; };

// ── One store, one metric, one window ─────────────────────────────────────────────────────────────────────────────
// { value, days } where days = resolved store-days the figure rests on. value null = nothing to say.
export function windowLevel(ds, loc, metric, range) {
  if (metric.kind === 'cash') {
    const ev = evaluateCashIntegrity(ds, loc, { range });
    return { value: ev.days >= 5 && ev.pct != null ? ev.pct : null, days: ev.days, cash: ev };
  }
  const days = Object.keys(metricSeries(ds, loc, range, metric.key)).length;
  if (!days) return { value: null, days: 0 };
  const v = metric.kind === 'mean' ? metricAvg(ds, [loc], range, metric.key) : metricRate(ds, [loc], range, metric.key);
  return { value: isNum(v) ? v : null, days };
}

// The three trailing levels and the proposed value (their median) for one store and one metric.
export function proposeForStore(ds, loc, metric, end) {
  const windows = {}; let longDays = 0, cashCrit = false;
  for (const w of GAP_WINDOWS) {
    const r = windowLevel(ds, loc, metric, cashIntegrityRange(w.days, end));
    windows[w.key] = r.value;
    if (w.key === 't3m') { longDays = r.days; if (r.cash && r.cash.level === 'crit') cashCrit = true; }
  }
  const have = Object.values(windows).filter(isNum);
  const out = { loc: normLoc(loc), metric: metric.key, field: metric.field, windows, days: longDays, value: null, mag: null, capped: false, raw: null };
  if (have.length < 2 || longDays < GAP_MIN_DAYS) return out;
  let v = median(have);
  out.raw = v;
  if (metric.kind === 'cash') {
    // Daily tab grades the SIZE of the miss (over and short are both misses), so the target is a magnitude. Floor at the old
    // 0.10% band (a target tighter than that makes nearly every day a "miss") and never above the 0.50% critical line: a store
    // already past the line must not be handed a goal that treats it as normal. It is stored negative, like the built-in values.
    let mag = Math.abs(v);
    if (mag > CASH_OS_CRIT_THRESHOLD) { mag = CASH_OS_CRIT_THRESHOLD; out.capped = true; }
    if (cashCrit) out.capped = true;
    mag = Math.max(mag, CASH_FLOOR);
    out.mag = mag;
    out.value = -roundTo(mag, metric.dec);
    return out;
  }
  v = Math.max(0, v);
  out.value = roundTo(v, metric.dec);
  out.mag = out.value;
  return out;
}

// ── Store profiles and peers ──────────────────────────────────────────────────────────────────────────────────────
// A store's profile is two facts we already hold: its STATE (INV_ORG_COORDS) and its sales-VOLUME BAND (low / mid /
// high thirds of stores ranked by average daily net sales over the last 91 days). Volume is the one that matters for
// most of these numbers: drawer opens and the dollar legs scale with it, and a high-volume drive-thru store does not run
// like a small one. Stores with no sales in the window (closed, not yet open) get no profile and are not anyone's peer.
export function buildStoreProfiles(ds, locs, end) {
  const range = cashIntegrityRange(91, end);
  const rows = [];
  for (const l of locs || []) {
    const loc = normLoc(l);
    if (!loc) continue;
    const avg = metricAvg(ds, [loc], range, 'sales');
    if (!(avg > 0)) continue;
    rows.push({ loc, state: scopeIdsForLoc(loc).state || null, avgDailySales: avg });
  }
  rows.sort((a, b) => a.avgDailySales - b.avgDailySales);
  const n = rows.length;
  rows.forEach((r, i) => { r.band = i < n / 3 ? 'low' : i < (2 * n) / 3 ? 'mid' : 'high'; });
  return Object.fromEntries(rows.map(r => [r.loc, r]));
}

// Peers of one store: same state AND same band, minus itself; when that is fewer than PEER_MIN, the same band across
// states. { peers: [loc], widened, basis } where basis is the sentence the screen shows.
export function peersOf(profiles, loc) {
  const me = profiles[normLoc(loc)];
  if (!me) return { peers: [], widened: false, basis: 'No sales in the last 13 weeks, so no peer group.' };
  const all = Object.values(profiles).filter(p => p.loc !== me.loc && p.band === me.band);
  const same = all.filter(p => p.state === me.state);
  if (same.length >= PEER_MIN) return { peers: same.map(p => p.loc), widened: false, basis: `${same.length} ${me.state || ''} stores in the ${me.band}-volume third`.replace('  ', ' ') };
  if (all.length >= PEER_MIN) return { peers: all.map(p => p.loc), widened: true, basis: `${all.length} stores in the ${me.band}-volume third (all states; too few in ${me.state || 'its state'})` };
  return { peers: [], widened: false, basis: 'Too few similar stores for a peer comparison.' };
}

// Relative gap of own vs peer median, floor-protected. Positive = own is higher than peers.
export function relGap(own, med, floorAbs) {
  return (own - med) / Math.max(Math.abs(med), floorAbs || 1e-9);
}

// ── The operator sentence: the number AND the decision ────────────────────────────────────────────────────────────
function pctWord(g) { return Math.round(Math.abs(g) * 100) + '%'; }
export function decisionLine(metric, p) {
  if (p.value == null) return 'Not enough recent days to propose a number. Leave the built-in target for now.';
  if (p.capped) return `Runs past the ${(CASH_OS_CRIT_THRESHOLD * 100).toFixed(2)}% critical line on its own history, so the proposal is held at the line. Fix the cash handling first; accept only to have a goal on the board.`;
  if (p.peerN < PEER_MIN) return 'No close peers to compare against. Judge it on the store\'s own trend, then accept or skip.';
  if (!p.flag) return 'In line with similar stores. Safe to accept.';
  const o = Math.abs(p.gap);
  if (p.flag === 'worse') {
    return metric.better === 'higher'
      ? `Runs ${pctWord(o)} below similar stores. Accepting makes today's level the goal; look at upselling and pricing before you accept.`
      : `Runs ${pctWord(o)} above similar stores. Accepting makes today's level the goal; find out why before you accept, or set the peer median by hand.`;
  }
  return metric.better === 'higher'
    ? `Runs ${pctWord(o)} above similar stores. Fine to accept.`
    : `Runs ${pctWord(o)} below similar stores. Fine to accept; if it looks too good, check the reports are arriving complete.`;
}

// ── Everything for the screen, and for the accept step ────────────────────────────────────────────────────────────
// opts: { now, end (a closed business day, Date), locs (active stores) }. Pure over ds.
// Returns { end, windows, profiles, byMetric: { [metricKey]: [ proposal... ] }, counts }.
// proposal = { loc, metric, field, windows:{t3m,t6w,t3w}, days, value, capped, peerMedian, peerN, widened, peerBasis, gap, flag, line }
export function computeGapProposals(ds, locs, opts = {}) {
  const end = opts.end || lastClosedBusinessDay(opts.now || new Date());
  const list = (locs || []).map(normLoc).filter(Boolean);
  const profiles = buildStoreProfiles(ds, list, end);
  const open = list.filter(l => profiles[l]);
  const byMetric = {}, counts = { stores: open.length, proposals: {}, flagged: {}, flaggedStores: 0, storesWithProposal: 0 };
  const flaggedLocs = new Set(), proposedLocs = new Set();
  for (const metric of GAP_METRICS) {
    const base = open.map(l => proposeForStore(ds, l, metric, end));
    const magByLoc = Object.fromEntries(base.filter(p => p.value != null).map(p => [p.loc, p.mag]));
    const rows = base.map(p => {
      const { peers, widened, basis } = peersOf(profiles, p.loc);
      const peerVals = peers.map(l => magByLoc[l]).filter(isNum);
      const row = { ...p, peerN: peerVals.length, widened, peerBasis: basis, peerMedian: null, gap: null, flag: null };
      if (p.value != null && peerVals.length >= PEER_MIN) {
        const med = median(peerVals);
        const g = relGap(p.mag, med, metric.floorAbs);
        const outside = p.mag > Math.max(...peerVals) || p.mag < Math.min(...peerVals);
        row.peerMedian = metric.kind === 'cash' ? -roundTo(med, metric.dec) : roundTo(med, metric.dec);
        row.gap = g;
        if (Math.abs(g) > FLAG_REL_GAP && outside) {
          const higher = g > 0;
          row.flag = (metric.better === 'lower') === higher ? 'worse' : 'better';
        }
      }
      if (p.capped) row.flag = 'worse';
      row.line = decisionLine(metric, row);
      return row;
    });
    byMetric[metric.key] = rows;
    counts.proposals[metric.key] = rows.filter(r => r.value != null).length;
    counts.flagged[metric.key] = rows.filter(r => r.flag).length;
    rows.forEach(r => { if (r.value != null) proposedLocs.add(r.loc); if (r.flag) flaggedLocs.add(r.loc); });
  }
  counts.storesWithProposal = proposedLocs.size;
  counts.flaggedStores = flaggedLocs.size;
  return { end, windows: GAP_WINDOWS, profiles, byMetric, counts };
}

// ── Accept: proposals -> store-scope target_overrides rows for every month of the year ────────────────────────────
// Only proposals with a value are written. `onlyUnflagged` is what "accept all" uses: a flagged store is accepted one
// at a time, after someone has looked at it.
export function buildGapOverrideRows(proposals, { year = GAP_TARGETS_YEAR, onlyUnflagged = false } = {}) {
  const rows = [];
  for (const p of proposals || []) {
    const metric = gapMetric(p.metric);
    if (!metric || p.value == null || !isNum(p.value)) continue;
    if (onlyUnflagged && p.flag) continue;
    for (let month = 1; month <= 12; month++) {
      rows.push({ scope_type: 'store', scope_id: String(parseInt(p.loc, 10)), field: metric.field, value: p.value, year, month });
    }
  }
  return rows;
}

// What is already accepted for a store/metric: the January value of the store-scope override (all twelve are written together).
export function acceptedValue(overridesIndex, loc, metricKey, year = GAP_TARGETS_YEAR) {
  const metric = gapMetric(metricKey);
  const e = metric && overridesIndex && overridesIndex[metric.field] && overridesIndex[metric.field][overridePeriodKey(year, 1)];
  const hit = e && e['store:' + String(parseInt(loc, 10))];
  return hit && hit.value != null ? hit.value : null;
}

// Display formatter shared by the screen and CSV.
export function fmtGap(metric, v) {
  if (v == null || !isNum(v)) return '—';
  if (metric.unit === 'pct') return (v * 100).toFixed(2) + '%';
  if (metric.unit === 'usd') return '$' + v.toFixed(2);
  return String(Math.round(v));
}
