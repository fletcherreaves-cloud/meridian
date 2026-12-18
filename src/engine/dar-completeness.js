// @ts-nocheck
// Structural-completeness check for DAR-shaped hourly/quarter-hour rows (v6.245).
//
// WHY (found live 2026-12-18): the owner's evening DAR upload carried a full Dec 16 and an
// IN-PROGRESS Dec 17 -- every store had all 96 quarter-hour rows for Dec 17, but sales stopped at
// 08:30 and the rest of the day was zero-filled (the DAR zero-fills hours that have not happened
// yet; it does not omit them -- see CLAUDE.md's "count(hour_slot)==24 does NOT detect an
// in-progress today"). Once the business day closed (4am rule) that snapshot was read as a
// finished day: ~10-17% of a normal day for every store, which fed the behind-LY alerts, the
// Today's Movers strip and the "Sales sources differ" badge.
//
// THE RULE (one signature, deliberately not two):
//   A closed store-day is PARTIAL when its last non-zero-sales slot is >= PARTIAL_TAIL_MINUTES (120)
//   earlier than the median last-non-zero slot of that store's own prior (up to 7) days in the same
//   row set. If the row set carries fewer than MIN_BASELINE_DAYS (3) prior days for the store, use
//   `fallbackBaseline` (a remembered per-store median from an earlier, wider read) and, failing that,
//   an absolute floor that also requires the zero-filled grid itself as evidence: last non-zero slot
//   before 17:00 AND zero-sales rows present >= 4h past it (a sparse fixture/upload that simply never
//   listed the late hours is NOT evidence of a truncated snapshot; a zero-filled grid is).
//
// WHY last-slot and not "sales < 50% of the same-weekday median": a zero-filled tail is the actual
// fingerprint of an in-progress/truncated snapshot. A sales-ratio test also fires on REAL collapses
// (storm closure, outage, a genuinely bad day) -- exactly the days an alert exists to surface -- and
// on legitimately low weekdays/holidays; a day that traded all the way to its normal close can
// never trip the last-slot test however low its sales were. It is also baseline-light (one number
// per day) and robust to a couple of earlier partial days (median of 7). Cost: a store that really
// closes 2+ hours early (holiday hours) reads as partial and falls through to the next source
// instead of being used -- the safe direction. A fully zero day is NOT partial (no last slot):
// a closed store stays a closed store.
//
// Only CLOSED business days are judged (dt < closedBefore, the current 4am-business date): today's
// in-progress day is legitimately partial and intraday consumers want it.
import { businessDate } from '../utils/date.js';

export const PARTIAL_TAIL_MINUTES = 120;
export const MIN_BASELINE_DAYS = 3;
export const BASELINE_DAYS = 7;
export const ABSOLUTE_FLOOR_MINUTES = 17 * 60;
export const ZERO_GRID_MINUTES = 240;

// "End Time" slot -> minutes since the business-day start's calendar midnight, with the after-
// midnight tail of the 4am business day mapped past 24:00 ("01:00" and "25:00" both -> 25h).
export function darSlotMinutes(slot) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(slot == null ? '' : slot));
  if (!m) return null;
  let mins = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  if (mins <= 240) mins += 1440;     // 00:15..04:00 end-times belong to the PREVIOUS business day's tail
  return mins;
}

export function minutesToHHMM(mins) {
  const mm = ((mins % 1440) + 1440) % 1440;
  return String(Math.floor(mm / 60)).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0');
}

const _unpad = (l) => String(parseInt(l, 10));
const _dayKey = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const _median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// opts: { dayField ('dt'|'date'), slotField ('hour_slot'|'hour'), salesField ('product_sales'|'sales'),
//         closedBefore ('YYYY-MM-DD', default current business date), fallbackBaseline (Map unpadLoc -> minutes) }
// Returns { partial: Map('unpadLoc|dt' -> { through, expected, loc, dt }), baselines: Map(unpadLoc -> minutes) }
export function findPartialStoreDays(rows, opts = {}) {
  const dayField = opts.dayField || 'dt', slotField = opts.slotField || 'hour_slot', salesField = opts.salesField || 'product_sales';
  const closedBefore = opts.closedBefore || businessDate();
  const lastByStore = new Map();                       // unpad loc -> Map(dt -> last non-zero slot minutes)
  const maxSlot = new Map();                           // 'loc|dt' -> latest slot present at all (zero-filled or not)
  for (const r of rows || []) {
    if (!r || r.loc == null) continue;
    const dt = _dayKey(r[dayField] != null ? r[dayField] : (r.dt || r.date));
    const mins = darSlotMinutes(r[slotField]);
    if (mins == null) continue;
    const loc = _unpad(r.loc);
    if (!(maxSlot.get(loc + '|' + dt) >= mins)) maxSlot.set(loc + '|' + dt, mins);
    if (!(Number(r[salesField]) > 0)) continue;
    let days = lastByStore.get(loc); if (!days) { days = new Map(); lastByStore.set(loc, days); }
    if (!(days.get(dt) >= mins)) days.set(dt, mins);
  }
  const partial = new Map(), baselines = new Map();
  for (const [loc, days] of lastByStore) {
    const dts = [...days.keys()].sort();
    for (let i = 0; i < dts.length; i++) {
      const dt = dts[i];
      if (dt >= closedBefore) continue;                // open (in-progress) day: legitimately partial
      // dts is sorted and unique, so the prior days are exactly dts[0..i) -- slice, don't re-scan (O(n) not O(n^2)).
      const prior = dts.slice(Math.max(0, i - BASELINE_DAYS), i).map(x => days.get(x));
      let expected = null;
      if (prior.length >= MIN_BASELINE_DAYS) expected = _median(prior);
      else if (opts.fallbackBaseline && opts.fallbackBaseline.get(loc) != null) expected = opts.fallbackBaseline.get(loc);
      const last = days.get(dt);
      const isPartial = expected != null ? last <= expected - PARTIAL_TAIL_MINUTES
        : (last < ABSOLUTE_FLOOR_MINUTES && (maxSlot.get(loc + '|' + dt) || 0) - last >= ZERO_GRID_MINUTES);
      if (isPartial) partial.set(loc + '|' + dt, { loc, dt, through: minutesToHHMM(last), expected: expected != null ? minutesToHHMM(expected) : null });
    }
    if (dts.length >= MIN_BASELINE_DAYS) baselines.set(loc, _median(dts.slice(-BASELINE_DAYS - 1).map(x => days.get(x))));
  }
  return { partial, baselines };
}

// Drops every row belonging to a partial CLOSED store-day. Pure; never mutates its input.
export function dropPartialClosedDays(rows, opts = {}) {
  const dayField = opts.dayField || 'dt';
  const { partial } = findPartialStoreDays(rows, opts);
  if (!partial.size) return rows || [];
  return (rows || []).filter(r => !(r && r.loc != null
    && partial.has(_unpad(r.loc) + '|' + _dayKey(r[dayField] != null ? r[dayField] : (r.dt || r.date)))));
}
