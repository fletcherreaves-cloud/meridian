// @ts-nocheck
// "Today so far" snapshot for At a Glance's Movers strip (v6.249).
//
// Each store's sales through the last COMPLETE hour of the current 4am business day (LifeLenz DAR,
// ds.lifelenzDarRows) against the same weekday last year (364 days back, trading-day basis -- lyDateFor)
// through the SAME hour (qsr_daily_activity hourly history, hour_slot = END of the hour).
//
// MEASURED ALIGNMENT (2026-12-18, memory/finding-movers-today-so-far-2026-12-18.md):
//   * lifelenz_dar.start_time is UTC; the store-local hour is America/Chicago (all 28 stores in constants.js carry
//     tz America/Chicago). Slot END hour = Chicago start hour + 1 (the same mapping lifelenzDarToDailyActivityShape's
//     _lifelenzDarHourSlot uses). Against qsr_daily_activity on 2026-11-16 the per-hour district curves match
//     hour for hour (06:00 slot 3,949 vs 3,949; 13:00 22,865 vs 22,865); shifting either way by an hour is off by ~65K.
//   * Full-day basis, complete days: LifeLenz == Operations Report product_sales within 0.5% on 157 of 162 store-days
//     (Dec 11-16). The 4 outliers all had <24 hourly rows (a MISSING hour), which is what the contiguity rule below catches.
//
// WHAT "COMPLETE HOUR" MEANS (a partially-landed hour is never counted):
//   1. the hour's END instant (start_time + 1h) is at or before the row's updated_at, i.e. the pull ran after the hour
//      was over (a pull at 11:06 local cannot carry a finished 11-12 hour, and an 10-11 hour caught mid-flight is not
//      counted as done) and, when `now` is given, not in the future;
//   2. every hour from the business-day start (slot end 05:00) through it has a row (no holes -- a missing row is a
//      missing hour, not a zero), and
//   3. after the store's first sales hour, no hour is flagged missing_actuals with zero sales (that is "actuals not
//      posted", not "nobody came"; the overnight closed hours before the first sale are legitimately flagged).
// The through-hour H is the latest hour that at least COVERAGE (80%) of stores have complete; a store short of H is
// left out of the comparison rather than compared on a different hour.
//
// Early in the day (fewer than MIN_THROUGH_HOUR) -> mode 'yesterday' (caller falls back to the last closed day).
import { unpadLoc } from '../constants.js';
import { businessDate } from '../utils/date.js';
import { lyDateFor } from './trading-days.js';

export const MIN_THROUGH_HOUR = 8;        // slot end hour: 05-08 = 3 full trading hours after the 5 AM open (~8-9 AM local given the pull lag)
export const COVERAGE = 0.8;
export const LY_FLOOR_FULL_DAY = 1000;    // same $1k comp guard Movers always used, applied to the store's LY FULL day so a partial-day sum is judged fairly
export const MAX_SWING_PCT = 200;
export const DAY_START_SLOT = 5;          // slot end hour of the first business-day hour (4-5 AM)

let _fmt = null;
export function chicagoHour(iso) {
  if (!_fmt) _fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', hourCycle: 'h23' });
  return parseInt(_fmt.format(new Date(iso)), 10);
}
// slot END hour on the 4am business-day clock: Chicago hours 0-3 are the tail (25-28), as qsr_daily_activity does.
export function slotEndHour(iso) { const h = chicagoHour(iso); return h < 4 ? h + 1 + 24 : h + 1; }
export function slotNum(s) { const m = /^(\d{1,2})/.exec(String(s || '')); return m ? parseInt(m[1], 10) : null; }
export function hourLabel(endHour) {
  const h = endHour % 24; const ap = h >= 12 && h < 24 ? 'PM' : 'AM'; const hh = h % 12 === 0 ? 12 : h % 12;
  return hh + ' ' + ap;
}

// Per store: the last slot-end hour H such that hours DAY_START_SLOT..H are all complete, plus their sums.
export function completeHoursByStore(llRows, { dt, now } = {}) {
  const byLoc = new Map();
  for (const r of llRows || []) {
    if (!r || String(r.dt).slice(0, 10) !== dt || r.startTime == null) continue;
    const loc = unpadLoc(r.loc);
    let g = byLoc.get(loc); if (!g) { g = new Map(); byLoc.set(loc, g); }
    g.set(slotEndHour(r.startTime), r);
  }
  const out = new Map();
  for (const [loc, hours] of byLoc) {
    let through = null, sales = 0, trans = 0, dtW = 0, dtT = 0, seenSales = false;
    for (let h = DAY_START_SLOT; h <= 28; h++) {
      const r = hours.get(h);
      if (!r) break;                                                   // hole -> stop (contiguity)
      const endMs = new Date(r.startTime).getTime() + 3600e3;
      const stamp = r.updatedAt ? new Date(r.updatedAt).getTime() : null;
      if (stamp != null && endMs > stamp) break;                       // pulled before the hour finished
      if (now != null && endMs > now.getTime()) break;                 // hour has not ended yet
      const ns = Number(r.netSales) || 0;
      if (ns > 0) seenSales = true;
      if (seenSales && r.missingActuals && ns === 0) break;            // actuals not posted yet
      through = h; sales += ns;
      const t = Number(r.transactions) || 0; trans += t;
      if (r.avgDtServiceTime != null && t > 0) { dtW += r.avgDtServiceTime * t; dtT += t; }
    }
    if (through != null) out.set(loc, { through, sales, dt: dtT > 0 ? dtW / dtT : null, trans });
  }
  return out;
}

// LY hourly rows (qsr_daily_activity-shaped: loc, hour_slot end-of-hour, product_sales) -> per store {atH(H), full}
export function lyThrough(lyRows, H) {
  const m = new Map();
  for (const r of lyRows || []) {
    const n = slotNum(r.hour_slot); if (n == null) continue;
    const loc = unpadLoc(r.loc);
    let a = m.get(loc); if (!a) { a = { atH: 0, full: 0 }; m.set(loc, a); }
    const v = Number(r.product_sales) || 0;
    a.full += v;
    if (n >= DAY_START_SLOT && n <= H) a.atH += v;
  }
  return m;
}

export function lyDayFor(bizDate) { return lyDateFor(bizDate, 'trading'); }

// → { mode:'today', through, asOfLabel, date, lyDate, perStore:[{loc, cur, ly, salesVsLYPct, dt}] , excluded } | { mode:'yesterday', reason }
export function todaySoFar({ llRows, lyRows, locs, now = new Date() }) {
  const dt = businessDate(now);
  const lyDate = lyDayFor(dt);
  const per = completeHoursByStore(llRows, { dt, now });
  const want = (locs || []).map(unpadLoc);
  const have = want.filter(l => per.has(l));
  if (!want.length || !have.length) return { mode: 'yesterday', reason: 'no complete hours', dt, lyDate };
  const need = Math.ceil(COVERAGE * want.length);
  const hs = have.map(l => per.get(l).through).sort((a, b) => b - a);
  const H = hs.length >= need ? hs[need - 1] : null;                   // latest hour >= COVERAGE of stores have complete
  if (H == null || H < MIN_THROUGH_HOUR) return { mode: 'yesterday', reason: 'too early', through: H, dt, lyDate };
  const ly = lyThrough(lyRows, H);
  const perStore = [], excluded = [];
  for (const loc of want) {
    const c = per.get(loc);
    if (!c || c.through < H) { excluded.push({ loc, reason: 'hours not all in yet' }); continue; }
    // sum only through H (a store may be further along than the district)
    const cur = H === c.through ? c.sales : null;
    perStore.push({ loc, cur, c });
  }
  // stores ahead of H: recompute their sum through H
  const llByLocHour = new Map();
  for (const r of llRows || []) {
    if (String(r.dt).slice(0, 10) !== dt || r.startTime == null) continue;
    llByLocHour.set(unpadLoc(r.loc) + '|' + slotEndHour(r.startTime), r);
  }
  const rows = [];
  for (const p of perStore) {
    let cur = 0, dW = 0, dT = 0;
    for (let h = DAY_START_SLOT; h <= H; h++) {
      const r = llByLocHour.get(p.loc + '|' + h); cur += Number(r && r.netSales) || 0;
      const t = Number(r && r.transactions) || 0;
      if (r && r.avgDtServiceTime != null && t > 0) { dW += r.avgDtServiceTime * t; dT += t; }
    }
    const l = ly.get(p.loc);
    if (!l || !(l.atH > 0) || !(l.full >= LY_FLOOR_FULL_DAY)) { excluded.push({ loc: p.loc, reason: 'no last-year baseline through that hour' }); rows.push({ loc: p.loc, cur, ly: l ? l.atH : 0, salesVsLYPct: null, dt: dT > 0 ? dW / dT : null }); continue; }
    const pct = ((cur - l.atH) / l.atH) * 100;
    if (Math.abs(pct) > MAX_SWING_PCT) { excluded.push({ loc: p.loc, reason: 'swing over 200% (comp guard)' }); rows.push({ loc: p.loc, cur, ly: l.atH, salesVsLYPct: null, dt: dT > 0 ? dW / dT : null }); continue; }
    rows.push({ loc: p.loc, cur, ly: l.atH, salesVsLYPct: pct, dt: dT > 0 ? dW / dT : null });
  }
  return { mode: 'today', through: H, asOfLabel: hourLabel(H), dt, lyDate, perStore: rows, excluded };
}
