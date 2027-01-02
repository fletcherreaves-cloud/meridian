// @ts-nocheck
// The Speed report (RISE trial, owner go 2027-01-02). Pure. It reads what the speed picks already saved and never makes a pick.
// One measure: seconds from the order to the food, parked cars left out, averaged by car. Same rushes, weeks and targets as the picks,
// so all 81 store and rush numbers come out the same as theirs. Earlier weeks live in their own table that the picks never read.
import { MIN_OVER, RUSHES, WEEKS, isHolidayWeek, isoAdd, mondayOf, whatGrows } from './speed-pick.js';
import { lastWeek, overLast, sortStores } from './front-page.js';

// A change counts as real past what nine in ten ordinary ones stay under. Measured on 333 four-week stretches per rush, Oct 2025 to
// Dec 2026, all stores (memory/speed-report-2027-01-02.md). SWING: a store against its own four weeks before. BIG: that change
// next to the other stores' change over the same weeks.
export const SWING = { 1: 25, 2: 31, 3: 40 };
export const BIG = { 1: 22, 2: 27, 3: 38 };
export const SAME = 10; // closer than this is "about the same"
const MIN_BEFORE = 3, TREND_WEEKS = 12, YEAR = 364;
export const IDS = Object.keys(RUSHES).map(Number);
export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const ok = r => !!r && r.cars > 0 && r.seconds > 0;
const avg = rows => { const a = rows.filter(ok), c = a.reduce((x, r) => x + r.cars, 0); return c ? a.reduce((x, r) => x + r.seconds * r.cars, 0) / c : null; };
const weigh = list => { const a = list.filter(x => x && x.v != null && x.w > 0), w = a.reduce((x, y) => x + y.w, 0); return w ? a.reduce((x, y) => x + y.v * y.w, 0) / w : null; };
const pad = l => String(l).padStart(7, '0');

// One row per store, every rush in it. weeks and history: [{ loc, week_start, rush, cars, seconds, parked_cars }]; where both have a
// week, `weeks` (the picks' own table) wins. targets: { paddedLoc: { 1: sec, 2: sec, 3: sec } }.
export function buildReport({ picks = [], weeks = [], history = [], targets = {}, lost = false }) {
  const at = {};
  for (const r of [...history, ...weeks]) ((at[pad(r.loc)] ||= {})[r.rush] ||= {})[r.week_start] = { cars: Number(r.cars), seconds: Number(r.seconds), parked: Number(r.parked_cars || 0) };
  const asOf = picks.reduce((m, p) => (!m || p.pick_date > m ? p.pick_date : m), null);
  const rows = picks.map(p => {
    const loc = pad(p.loc), by = at[loc] || {}, full = w => IDS.every(r => ok(by[r]?.[w]));
    // The pick's own weeks, so a store that opened partway through a week starts at its first whole one, as the picks do. A store
    // with a day missing has no weeks saved today. Its earlier full weeks still say something.
    const saved = p.numbers?.reason !== 'day-missing' && !!p.weeks?.length && p.weeks.every(full);
    const holes = new Set((p.numbers?.missing || []).map(m => mondayOf(m.dt)));
    const used = saved ? p.weeks : Object.keys(by[1] || {}).filter(w => w < mondayOf(p.pick_date) && !isHolidayWeek(w) && !holes.has(w) && full(w)).sort().reverse().slice(0, WEEKS);
    const rushes = {};
    for (const r of IDS) {
      const list = used.map(w => by[r]?.[w]), seconds = avg(list), target = Number(p.numbers?.[r]?.target || targets[loc]?.[r]) || null, cars = list.reduce((a, x) => a + (x?.cars || 0), 0);
      if (seconds != null) rushes[r] = { seconds, target, cars, over: target ? Math.round(seconds) - Math.round(target) : null, parked: list.reduce((a, x) => a + (x?.parked || 0), 0) / cars };
    }
    const overs = IDS.filter(r => rushes[r]?.over != null).sort((a, b) => rushes[b].over - rushes[a].over);
    return { loc, pick: p, weeks: [...used].sort(), saved, rushes, worst: overs[0] || null, by };
  }).sort((a, b) => (b.rushes[b.worst]?.over ?? -1e9) - (a.rushes[a.worst]?.over ?? -1e9));
  const piles = sortStores(picks, asOf);
  return { asOf, rows, piles, first: piles.work[0] || null, lost };
}

const row = (rep, loc) => rep.rows.find(r => r.loc === pad(loc));
// The four normal weeks just before the ones in the report.
export function weeksBefore(r, rush) {
  const from = r.weeks[0]; if (!from) return [];
  return Object.keys(r.by[rush] || {}).filter(w => w < from && w >= isoAdd(from, -7 * 9) && !isHolidayWeek(w) && ok(r.by[rush][w])).sort().reverse().slice(0, WEEKS).sort();
}
// Seconds slower (above zero) or faster than those weeks. Null without at least three of them.
const change = (r, rush) => { const b = weeksBefore(r, rush); return b.length >= MIN_BEFORE && r.rushes[rush] ? Math.round(r.rushes[rush].seconds) - Math.round(avg(b.map(w => r.by[rush][w]))) : null; };
// Seconds over the same weeks a year earlier. Null when too few of them are there.
const yearAgo = (r, rush) => { const a = r.weeks.map(w => r.by[rush]?.[isoAdd(w, -YEAR)]).filter(ok); return a.length && a.length >= Math.min(MIN_BEFORE, r.weeks.length) ? avg(a) : null; };

// One square of the map: seconds over target, against its own four normal weeks before, or against the same weeks last year.
export function square(r, rush, view) {
  const x = r.rushes[rush]; if (!x) return null;
  if (view === 'own') return change(r, rush);
  if (view === 'lastYear') { const y = yearAgo(r, rush); return y == null ? null : Math.round(x.seconds) - Math.round(y); }
  return x.over;
}

// One store and rush beside its own trend, the same weeks last year, the rest of its patch, and every other store.
export function compare(rep, loc, rush, patch = []) {
  const r = row(rep, loc), x = r?.rushes[rush]; if (!x) return null;
  const before = weeksBefore(r, rush);
  const others = rep.rows.filter(o => o.loc !== r.loc), mates = others.filter(o => patch.map(pad).includes(o.loc));
  const over = list => weigh(list.map(o => ({ v: o.rushes[rush]?.over, w: o.rushes[rush]?.cars })));
  return {
    now: x.seconds, over: x.over,
    own: before.length >= MIN_BEFORE ? avg(before.map(w => r.by[rush][w])) : null, before,
    lastYear: yearAgo(r, rush), lost: rep.lost,
    patch: over(mates), patchCount: mates.filter(o => o.rushes[rush]?.over != null).length,
    all: over(others), allCount: others.filter(o => o.rushes[rush]?.over != null).length,
    parkedAll: weigh(others.map(o => ({ v: o.rushes[rush]?.parked, w: o.rushes[rush]?.cars }))),
  };
}

// Twelve weeks for the small chart, oldest first.
export function trend(rep, loc, rush) {
  const r = row(rep, loc); if (!r) return [];
  const s = r.by[rush] || {}, last = Object.keys(s).filter(w => isoAdd(w, 6) < rep.asOf).sort().at(-1); if (!last) return [];
  const base = new Set(weeksBefore(r, rush));
  return Array.from({ length: TREND_WEEKS }, (_, i) => isoAdd(last, -7 * (TREND_WEEKS - 1 - i))).map(w => ({ week: w, seconds: ok(s[w]) ? s[w].seconds : null, lastYear: ok(s[isoAdd(w, -YEAR)]) ? s[isoAdd(w, -YEAR)].seconds : null, used: r.weeks.includes(w), before: base.has(w), holiday: isHolidayWeek(w) }));
}

// Did its own trend move more than usual next to the other stores over the same weeks? About 1 square in 10 passes by ordinary swing,
// so a pass is a reason to look again, not proof. Nobody records which stores changed something, so "the others" is all of them.
export function evaluate(rep, loc, rush) {
  const r = row(rep, loc), mine = r ? change(r, rush) : null;
  const rest = weigh(rep.rows.filter(o => o !== r).map(o => ({ v: change(o, rush), w: o.rushes[rush]?.cars })));
  if (mine == null || rest == null) return { verdict: 'none', mine, rest };
  const gap = mine - rest;
  return { mine, rest, gap, verdict: Math.abs(gap) < BIG[rush] ? 'unclear' : gap < 0 ? 'better' : 'worse' };
}

// The days of the week inside the report's weeks, Monday first. days: speed_rush_days rows for one store.
const dow = iso => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
export function byDay(days, rush, weeks) {
  const use = days.filter(d => d.rush === rush && weeks.includes(mondayOf(d.dt)));
  return DAY_NAMES.map((_, i) => avg(use.filter(d => dow(d.dt) === i).map(d => ({ cars: Number(d.cars), seconds: Number(d.seconds) }))));
}

// Which part of the wait grows on this store's slow days, by the same rule as the picks.
export const slowPart = (days, rush, weeks) => whatGrows(days.filter(d => d.rush === rush && weeks.includes(mondayOf(d.dt))).map(d => ({ cars: Number(d.cars), seconds: Number(d.seconds), line: d.line_time, win1: d.win1_time, win2: d.win2_time })));

// People short (below zero) or extra in a rush: LifeLenz's people who worked less the people the guests needed, each hour, averaged.
// Hours with a missing punch are left out. rows: lifelenz_dar for one store, with `hour` already in Central time.
const HOURS = { 1: [7, 8], 2: [11, 12, 13], 3: [17, 18] };
export function people(rows, rush, weeks) {
  const use = rows.filter(d => !d.missing && d.diff != null && HOURS[rush].includes(d.hour) && weeks.includes(mondayOf(d.dt)));
  const mean = a => (a.length ? a.reduce((x, d) => x + d.diff, 0) / a.length : null);
  return { avg: mean(use), byDay: DAY_NAMES.map((_, i) => mean(use.filter(d => dow(d.dt) === i))), hours: use.length };
}

// What to do with one square: leave it, hold, go to the store's own pick first, or work on it.
export function stance(rep, loc, rush) {
  const r = row(rep, loc), x = r?.rushes[rush], p = r?.pick; if (!x || x.over == null) return { kind: 'unknown' };
  if (p.status === 'pick' && p.rush === rush) return overLast(p) < MIN_OVER ? { kind: 'hold', week: lastWeek(p) } : { kind: 'work' };
  if (x.over < MIN_OVER) return { kind: 'leave' };
  if (p.status === 'pick') return { kind: 'other', rush: p.rush };
  return { kind: 'work', early: r.weeks.length < WEEKS };
}
