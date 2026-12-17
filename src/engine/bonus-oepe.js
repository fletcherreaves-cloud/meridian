// @ts-nocheck
// Open-to-11pm OEPE -- the bonus metric (card req-1797474900004, 2026-12-17).
//
// Managers and supervisors earn their bonus from OEPE w/o Parked measured from the drive-thru
// OPENING through the 10-11pm hour, every day, year to date. Source is the Daily Activity Report
// (dar_rows, quarter-hour, `hour` = END of the slot: "06:00" is 5:45-6:00), because Glimpse's
// total-day times run well below it. There is no drive-thru car count in the DAR, so the daily and
// YTD figures are guest-count weighted: sum(oepe * gc) / sum(gc) over every counted slot, never an
// average of averages. Patch and company rollups sum the same two legs; they never mean store means.
//
// The window, per store-day (hours come from the editable store_dt_hours list, never from code):
//   start = max(drive-thru opening, 5:00 AM)   -- the 24-hour day starts at 5:00 AM (owner, Dec 16),
//                                                 so a 24-hour store and a 5:00 AM store share a start
//   end   = close time, default 11:00 PM; a close ending in :59 means the next full hour
//   a quarter-hour slot counts when start < slotEnd <= end, so the first counted slot is "05:15".
//
// A store-day only counts when it is COMPLETE: all 96 quarter-hour rows (the file's shape) with the
// whole window present, and the business day closed. A part day is left out and shown as such; a day
// with no rows is a missing store-day and is named; an hourly (24-row) store-day is shown as such and
// not counted (the quarter-hour file is the contract). Pre-open activity is shown, not counted.
import { isStoreActive, activeStoreLocs, INV_ORG_COORDS, STORE_NAMES } from '../constants.js';

export const BONUS_FALLBACK_TARGET = 145;       // seconds -- 2026 dates, or a store with no 2027 bonus target
export const DAY_START_MIN = 5 * 60;            // 5:00 AM: first minute of the 24-hour business day
export const DEFAULT_OPEN_MIN = 5 * 60;
export const DEFAULT_CLOSE_MIN = 23 * 60;       // through the 10-11pm hour
export const QUARTER_ROWS_PER_DAY = 96;

// 'HH:MM' -> minutes. Hours may exceed 23 (the DAR labels run 04:15 ... 28:00). Anything unreadable -> null.
export function clockToMin(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t == null ? '' : t).trim());
  if (!m) return null;
  return +m[1] * 60 + +m[2];
}
export function minToClock(min) {
  if (min == null) return '';
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}
// A close ending in :59 is the next full hour (21:59 is a 10:00 PM close).
export function normalizeCloseMin(t) {
  const m = clockToMin(t);
  if (m == null) return null;
  return m % 60 === 59 ? m + 1 : m;
}
const dowOf = (dateStr) => new Date(dateStr + 'T12:00:00Z').getUTCDay(); // 0 = Sunday
const unpad = (l) => String(parseInt(l, 10));
const dstr = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// Most specific rule wins: on_date > dow > default (dow and on_date both null) > engine default.
export function resolveHours(hoursRows, loc, dateStr) {
  const L = unpad(loc);
  const mine = (hoursRows || []).filter((r) => unpad(r.loc) === L);
  const dow = dowOf(dateStr);
  const byDate = mine.find((r) => r.on_date && dstr(r.on_date) === dateStr);
  const byDow = mine.find((r) => !r.on_date && r.dow != null && +r.dow === dow);
  const dflt = mine.find((r) => !r.on_date && r.dow == null);
  const rule = byDate || byDow || dflt || null;
  const is24h = !!(rule && rule.is_24h);
  const openMin = rule && rule.open_time ? clockToMin(rule.open_time) : (is24h ? 0 : DEFAULT_OPEN_MIN);
  const closeMin = rule && rule.close_time ? normalizeCloseMin(rule.close_time) : DEFAULT_CLOSE_MIN;
  return {
    closed: !!(rule && rule.is_closed),
    is24h,
    openMin: openMin == null ? DEFAULT_OPEN_MIN : openMin,
    closeMin: closeMin == null ? DEFAULT_CLOSE_MIN : closeMin,
    startMin: Math.max(openMin == null ? DEFAULT_OPEN_MIN : openMin, DAY_START_MIN),
    source: byDate ? 'date' : byDow ? 'dow' : dflt ? 'default' : 'engine',
  };
}

// Shape of one store-day's rows: 'quarter' (96 rows), 'hourly' (every label on the hour, <= 28 rows),
// 'part' (anything else short of 96), 'over' (more than 96).
export function darShape(rows) {
  const n = (rows || []).length;
  if (n === QUARTER_ROWS_PER_DAY) return 'quarter';
  if (n > QUARTER_ROWS_PER_DAY) return 'over';
  if (n > 0 && n <= 28 && rows.every((r) => { const m = clockToMin(r.hour); return m != null && m % 60 === 0; })) return 'hourly';
  return 'part';
}

// The window's slot labels, in minutes: every quarter-hour end in (start, end].
export function windowSlots(startMin, endMin) {
  const out = [];
  for (let m = startMin + 15; m <= endMin; m += 15) out.push(m);
  return out;
}

// One store-day. `rows` = that store-day's dar rows ({hour, oepePk | oepe_pk, gc, sales}).
// Returns { status, num, gc, oepe, slots, ... }:
//   status 'complete'  -> counted
//   status 'missing'   -> no rows at all
//   status 'hourly'    -> 24-row hourly file, not counted
//   status 'part'      -> short of 96 rows or a window slot absent, not counted
//   status 'open'      -> the business day is not over yet, not counted
//   status 'closed'    -> the hours list says the store is closed that day, not counted and not expected
// oepeCol: which DAR column is the metric. 'oepePk' = "OEPE W/O Parked" (the bonus metric).
export function bonusStoreDay(rows, hours, { oepeCol = 'oepePk', isOpenDay = false } = {}) {
  const win = { startMin: hours.startMin, endMin: hours.closeMin, is24h: hours.is24h, openMin: hours.openMin };
  const base = { win, rows: (rows || []).length, num: 0, gc: 0, oepe: null, slots: 0, firstSalesSlot: null, preOpen: null };
  if (hours.closed) return { ...base, status: 'closed' };
  if (!rows || !rows.length) return { ...base, status: 'missing' };
  const shape = darShape(rows);
  const val = (r) => {
    const v = oepeCol === 'oepe' ? (r.oepe ?? null) : (r.oepePk ?? r.oepe_pk ?? null);
    return v == null ? null : +v;
  };
  const byMin = new Map();
  for (const r of rows) { const m = clockToMin(r.hour); if (m != null) byMin.set(m, r); }
  // First sales (any slot with a guest and an OEPE reading) and pre-open activity: shown, never counted.
  let first = null, pre = null;
  for (const m of [...byMin.keys()].sort((a, b) => a - b)) {
    const r = byMin.get(m), v = val(r), gc = +r.gc || 0;
    if (gc > 0 && v > 0) {
      if (first == null) first = m;
      // Pre-open: activity in a slot that ended at or before the listed opening. Skipped on a 24-hour
      // day, where the 5:00 AM start is a rule rather than a reported opening time.
      if (!hours.is24h && m <= hours.openMin && pre == null) pre = m;
    }
  }
  const out = { ...base, firstSalesSlot: first, preOpen: pre };
  if (isOpenDay) return { ...out, status: 'open' };
  if (shape === 'hourly') return { ...out, status: 'hourly' };
  if (shape !== 'quarter') return { ...out, status: 'part' };
  let num = 0, gc = 0, slots = 0;
  for (const m of windowSlots(hours.startMin, hours.closeMin)) {
    const r = byMin.get(m);
    if (!r) return { ...out, status: 'part' }; // a window slot absent -> part day
    const v = val(r), g = +r.gc || 0;
    if (g > 0 && v != null) { num += v * g; gc += g; slots++; }
  }
  return { ...out, status: 'complete', num, gc, slots, oepe: gc > 0 ? num / gc : null };
}

// ── Scoreboard ───────────────────────────────────────────────────────────────
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Collapses a sorted list of {date, reason} into runs "Dec 12-14 (hourly file)" -- named, never summarised
// away. Returns [{from, to, reason, days}].
export function collapseRuns(items) {
  const out = [];
  for (const it of [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const last = out[out.length - 1];
    if (last && last.reason === it.reason && addDays(last.to, 1) === it.date) { last.to = it.date; last.days++; }
    else out.push({ from: it.date, to: it.date, reason: it.reason, days: 1 });
  }
  return out;
}

const REASON = { missing: 'no DAR rows', hourly: 'hourly file (24 rows), not quarter-hour', part: 'part day (short of 96 quarter-hours)', open: 'business day not over' };

// Everything the panel shows, pure.
//   darRows   : dar_rows ({loc,date,hour,oepePk|oepe_pk,gc})
//   hoursRows : store_dt_hours rows
//   targets   : { loc: { tBonusOepe } } for `year` (the 2027 yearly targets), may be {}
//   year      : the scoreboard year; to = last closed business day; from = max(Jan 1, first DAR date)
//   locs      : stores in scope (default: every active store)
export function buildBonusScoreboard({ darRows, hoursRows, targets, year, to, locs, oepeCol = 'oepePk', fallbackTarget = BONUS_FALLBACK_TARGET, now = null } = {}) {
  const jan1 = year + '-01-01';
  const toDate = to || (year + '-12-31');
  const openDayFrom = now ? dstr(now) : null; // dates on/after this are still in progress
  const byDay = new Map(); // loc|date -> rows
  let firstDar = null;
  for (const r of darRows || []) {
    const d = dstr(r.date);
    if (d < jan1 || d > toDate) continue;
    if (firstDar == null || d < firstDar) firstDar = d;
    const k = unpad(r.loc) + '|' + d;
    let a = byDay.get(k); if (!a) byDay.set(k, (a = [])); a.push(r);
  }
  const from = firstDar || jan1;
  const universe = (locs || activeStoreLocs(null, toDate)).map(unpad)
    .filter((l) => isStoreActive(l, toDate) && !(hoursRows || []).some((h) => unpad(h.loc) === l && !h.dow && !h.on_date && h.is_closed));
  const stores = universe.map((loc) => {
    let num = 0, gc = 0, counted = 0, expected = 0;
    const notCounted = [], earlyActivity = [], dayRows = [];
    for (let d = from; d <= toDate; d = addDays(d, 1)) {
      if (!isStoreActive(loc, d)) continue;
      const hours = resolveHours(hoursRows, loc, d);
      if (hours.closed) continue;
      expected++;
      const sd = bonusStoreDay(byDay.get(loc + '|' + d), hours, { oepeCol, isOpenDay: !!openDayFrom && d >= openDayFrom });
      dayRows.push({ date: d, status: sd.status, oepe: sd.oepe, gc: sd.gc, win: sd.win });
      if (sd.status === 'complete') { num += sd.num; gc += sd.gc; counted++; }
      else notCounted.push({ date: d, reason: sd.status });
      if (sd.preOpen != null) earlyActivity.push({ date: d, slot: minToClock(sd.preOpen), openAt: minToClock(sd.openMin ?? sd.win.openMin) });
    }
    const t = targets && targets[loc] && targets[loc].tBonusOepe;
    const hasTarget = t != null && isFinite(+t) && +t > 0;
    return {
      loc, name: STORE_NAMES[loc] || loc,
      patch: (INV_ORG_COORDS[loc] || {}).sup || 'Unassigned', state: (INV_ORG_COORDS[loc] || {}).state || '',
      num, gc, oepe: gc > 0 ? num / gc : null,
      target: hasTarget ? +t : fallbackTarget, targetIsFallback: !hasTarget || year < 2027,
      counted, expected,
      notCounted, runs: collapseRuns(notCounted.map((n) => ({ date: n.date, reason: n.reason }))),
      earlyActivity,
      lastWindow: dayRows.length ? dayRows[dayRows.length - 1].win : null,
    };
  }).map((s) => {
    // 2026 dates are graded against the fallback regardless of any target a 2027 row might carry.
    if (year < 2027) return { ...s, target: fallbackTarget, targetIsFallback: true };
    return s;
  }).map((s) => ({ ...s, vsTarget: s.oepe == null ? null : s.oepe - s.target }));

  const roll = (list, key, label) => {
    const num = list.reduce((a, s) => a + s.num, 0), gc = list.reduce((a, s) => a + s.gc, 0);
    // Target weights follow the same guest counts as the figure, so the comparison stays like-for-like.
    const tw = list.reduce((a, s) => a + s.target * s.gc, 0);
    const oepe = gc > 0 ? num / gc : null, target = gc > 0 ? tw / gc : null;
    return { key, label, num, gc, oepe, target, vsTarget: oepe == null ? null : oepe - target, stores: list.length,
      counted: list.reduce((a, s) => a + s.counted, 0), expected: list.reduce((a, s) => a + s.expected, 0),
      anyFallback: list.some((s) => s.targetIsFallback) };
  };
  const patchNames = [...new Set(stores.map((s) => s.patch))].sort();
  const patches = patchNames.map((p) => roll(stores.filter((s) => s.patch === p), p, p));
  const district = roll(stores, 'all', 'All stores');
  return { year, from, to: toDate, stores, patches, district };
}

// Status of one figure against its target for the "say the decision" line. Lower OEPE is better.
export function bonusVerdict(oepe, target) {
  if (oepe == null) return { tone: 'muted', text: 'No complete day yet' };
  const gap = oepe - target;
  if (gap <= 0) return { tone: 'good', text: 'On target: ' + Math.round(-gap) + ' s under' };
  if (gap <= 10) return { tone: 'warn', text: 'Close: ' + Math.round(gap) + ' s over, find the slow hour' };
  return { tone: 'crit', text: 'Behind: ' + Math.round(gap) + ' s over, bonus at risk' };
}

export { REASON as BONUS_REASON_TEXT };
