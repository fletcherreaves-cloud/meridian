// @ts-nocheck
// The owner's front page (one move a day, step 3, owner go 2027-01-01). Pure: this morning's saved speed picks in, every store in
// exactly one pile out. It never makes a pick of its own. Measurements behind the 15 seconds and the thank-you rule:
// memory/one-move-front-page-step3-2027-01-02.md.
import { MIN_OVER, RUSHES, isHolidayWeek, isoAdd, mondayOf, whatGrows } from './speed-pick.js';

const nums = p => p.numbers?.[p.rush] || {};
export const lastWeek = p => nums(p).weekly?.[0] || null;
export const overLast = p => { const w = lastWeek(p); return w ? Math.round(w.seconds) - Math.round(p.target) : Math.round(p.seconds - p.target); };
// The slowest rush that isn't the pick, when it was 15+ over its own target in the same newest full week. Null when there is none,
// or when that rush has no target or no number for the week. A store with no pick has all three rushes checked.
export function slowElsewhere(p) {
  const at = (r, week) => { const n = p.numbers?.[r], w = n?.weekly?.find(x => !week || x.week === week), t = Number(n?.target); return w && Number(w.seconds) > 0 && t > 0 ? { rush: Number(r), week: w.week, over: Math.round(w.seconds) - Math.round(t) } : null; };
  return Object.keys(RUSHES).filter(r => Number(r) !== p.rush).map(r => at(r, lastWeek(p)?.week)).filter(x => x && x.over >= MIN_OVER).sort((x, y) => y.over - x.over)[0] || null;
}
const byCost = (a, b) => (nums(b).cost || 0) - (nums(a).cost || 0);

// work: has a pick and its newest full week was 15+ over. hold: has a pick, newest full week closer than that, so change nothing.
// near: no pick needed. unknown: not enough weeks, no target, or a day missing. late: nothing saved for today.
export function sortStores(picks, todayISO) {
  const today = picks.filter(p => p.pick_date === todayISO), pick = today.filter(p => p.status === 'pick');
  return {
    work: pick.filter(p => overLast(p) >= MIN_OVER).sort(byCost),
    hold: pick.filter(p => overLast(p) < MIN_OVER).sort((a, b) => overLast(a) - overLast(b)),
    near: today.filter(p => p.status === 'nothing' && p.numbers?.reason === 'near-target'),
    unknown: today.filter(p => p.status === 'nothing' && p.numbers?.reason !== 'near-target'),
    late: picks.filter(p => p.pick_date !== todayISO),
    total: picks.length,
  };
}

const part = d => ({ cars: d.cars, seconds: d.seconds, line: d.line_time, win1: d.win1_time, win2: d.win2_time });
// What grows on slow days: the saved answer, or worked out the same way for a pick saved before that was kept.
export function growsFor(p, days) {
  const n = nums(p);
  if ('grows' in n) return n.grows;
  return whatGrows(days.filter(d => d.loc === p.loc && d.rush === p.rush && p.weeks.includes(mondayOf(d.dt))).map(part));
}

// Who to thank: one rush that hit its target on a quarter of days or fewer, then on three quarters or more, for two weeks or longer.
// At least seven of those days are outside the holiday weeks, which look fast everywhere, and the time with parked cars counted
// fell by 15% too, so parking more cars can't earn it. Returns the biggest change, or null. Most days there is nobody.
export const HELD_DAYS = 14, NORMAL_DAYS = 7, LOOK_DAYS = 49;
export function whoToThank(picks, days, asOf) {
  const from = isoAdd(asOf, -LOOK_DAYS), by = {};
  for (const d of days) if (d.dt >= from && d.dt < asOf && d.cars >= 20 && d.seconds > 0) (by[`${d.loc}|${d.rush}`] ||= []).push(d);
  let best = null;
  for (const p of picks) for (const r of Object.keys(RUSHES)) {
    const t = Number(p.numbers?.[r]?.target), list = (by[`${p.loc}|${r}`] || []).sort((a, b) => (a.dt < b.dt ? -1 : 1));
    if (!(t > 0)) continue;
    const hits = a => a.filter(d => d.seconds <= t).length, mean = a => a.reduce((x, d) => x + Number(d.seconds_total || d.seconds), 0) / a.length;
    for (let i = HELD_DAYS; i <= list.length - HELD_DAYS; i++) {
      if (list[i].seconds > t) continue; // it starts on a day that hit
      const before = list.slice(0, i), since = list.slice(i), hb = hits(before), hs = hits(since), gain = hs / since.length - hb / before.length;
      if (hs / since.length < .75 || hb / before.length > .25 || mean(since) > .85 * mean(before)) continue;
      if (since.filter(d => !isHolidayWeek(mondayOf(d.dt))).length < NORMAL_DAYS) continue;
      if (!best || gain > best.gain) best = { loc: p.loc, rush: Number(r), since: since[0].dt, before: [hb, before.length], after: [hs, since.length], gain };
    }
  }
  return best;
}
