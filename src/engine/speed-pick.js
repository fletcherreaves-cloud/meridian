// @ts-nocheck
// The speed pick: for one store, the one rush to work on (one move a day, step 2, owner go 2027-01-01).
// Pure. scripts/lib/speed-rush-pull.mjs runs it each morning and saves the answer; the screen only shows what was saved.
//
// The rule, version 1:
//   1. Average the last four full weeks (Monday to Sunday), weighted by cars. Skip a week with Thanksgiving, Christmas or New
//      Year's Day in it, and a week that never came in whole.
//   2. Take the rush with the most seconds over target times cars, only if it runs at least 15 seconds over. Else nothing today.
//      A rush that was at target both of the last two weeks is not picked.
//   3. Keep a pick until that rush is at target two weeks in a row, or another rush has cost more two weeks in a row.
//   4. If the newest week is not all in, there is no pick: the numbers are late.
// Seconds are OEPE without parked cars, the measure the yearly rush targets are set in.
export const RULE_VERSION = 'speed-1';
export const MIN_OVER = 15;
export const WEEKS = 4;
export const LATE_DAYS = 7; // after this many days a week that is still not whole is skipped instead of waited for
const LOOK_BACK = 10;

export const RUSHES = {
  1: { name: 'Breakfast', hours: '7-9am', target: 'oepe_pk1', slice: '7am-9am' },
  2: { name: 'Lunch', hours: '11am-2pm', target: 'oepe_pk2', slice: '11am-2pm' },
  3: { name: 'Dinner', hours: '5-7pm', target: 'oepe_pk3', slice: '5pm-7pm' },
};
const IDS = [1, 2, 3];

const utc = s => new Date(`${s}T00:00:00Z`);
export const isoAdd = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = s => isoAdd(s, -((utc(s).getUTCDay() + 6) % 7));

export function thanksgiving(year) {
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return `${year}-11-${String(1 + ((4 - first + 7) % 7) + 21).padStart(2, '0')}`;
}
export function isHolidayWeek(monday) {
  const sunday = isoAdd(monday, 6);
  return [monday, sunday].some(d => {
    const y = Number(d.slice(0, 4));
    return [`${y}-01-01`, thanksgiving(y), `${y}-12-25`].some(h => h >= monday && h <= sunday);
  });
}
// Mondays of the normal weeks that had fully ended before asOf, newest first.
export function normalWeeks(asOf, n = LOOK_BACK) {
  const out = [];
  for (let m = isoAdd(mondayOf(asOf), -7), i = 0; i < n; i++, m = isoAdd(m, -7)) if (!isHolidayWeek(m)) out.push(m);
  return out;
}

const ok = r => !!r && Number(r.cars) > 0 && Number(r.seconds) > 0;
const cost = (r, t) => Math.max(0, Number(r.seconds) - t) * Number(r.cars);

// weeks: { monday: { 1: { cars, seconds, line, win1, win2 }, 2: ..., 3: ... } }   whole: Set of Mondays with all 7 days of all 3 rushes
// targets: { 1: sec, 2: sec, 3: sec }   previous: the rush of the last saved pick, or null
// A store with fewer than four weeks gets no pick, but its rushes so far come back with it so the screen can show them.
// Returns { status: 'pick' | 'nothing' | 'late', reason, rush, weeks, seconds, target, over, cars, rushes, last }
export function pickSpeed({ asOf, weeks = {}, whole = new Set(), targets = {}, previous = null }) {
  const normal = normalWeeks(asOf);
  const isWhole = m => whole.has(m) && IDS.every(r => ok(weeks[m]?.[r]));
  const newest = normal[0];
  if (newest && !isWhole(newest) && asOf <= isoAdd(newest, 6 + LATE_DAYS)) return { status: 'late', reason: 'week-not-in', rush: null, weeks: [newest] };
  const use = normal.filter(isWhole).slice(0, WEEKS);
  const hasTargets = IDS.every(r => Number(targets[r]) > 0);
  if (use.length < WEEKS && !(hasTargets && use.length)) return { status: 'nothing', reason: 'needs-four-weeks', rush: null, weeks: use };
  if (!hasTargets) return { status: 'nothing', reason: 'no-target', rush: null, weeks: use };

  const rushes = {};
  for (const r of IDS) {
    const rows = use.map(m => weeks[m][r]), cars = rows.reduce((a, x) => a + Number(x.cars), 0), t = Number(targets[r]);
    const avg = k => rows.reduce((a, x) => a + Number(x[k] || 0) * Number(x.cars), 0) / cars;
    const seconds = avg('seconds');
    rushes[r] = {
      cars, seconds, target: t, over: seconds - t, cost: Math.max(0, seconds - t) * cars,
      parts: { line: avg('line'), win1: avg('win1'), win2: avg('win2') },
      weekly: use.map(m => ({ week: m, cars: Number(weeks[m][r].cars), seconds: Number(weeks[m][r].seconds) })),
      atTarget2: use.length > 1 && [0, 1].every(i => Number(weeks[use[i]][r].seconds) <= t),
    };
  }
  if (use.length < WEEKS) return { status: 'nothing', reason: 'needs-four-weeks', rush: null, weeks: use, rushes };
  const weekCost = (i, r) => cost(weeks[use[i]][r], Number(targets[r]));
  const answer = (rush, reason) => ({ status: 'pick', reason, rush, weeks: use, seconds: rushes[rush].seconds, target: rushes[rush].target, over: rushes[rush].over, cars: rushes[rush].cars, rushes });

  if (previous && rushes[previous] && !rushes[previous].atTarget2) {
    const beaten = IDS.some(r => r !== previous && [0, 1].every(i => weekCost(i, r) > weekCost(i, previous)));
    if (!beaten) return answer(previous, 'kept');
  }
  const best = IDS.filter(r => rushes[r].over >= MIN_OVER && !rushes[r].atTarget2).sort((a, b) => rushes[b].cost - rushes[a].cost)[0];
  if (!best) return { status: 'nothing', reason: 'near-target', rush: null, weeks: use, rushes };
  return answer(best, best === previous ? 'kept' : 'new');
}

// Which part of the time grows when this store is slow: its slowest third of days against its fastest third, same rush.
// The longest part is not always that part. It is a pattern in the store's own days, not proof of a cause.
// days: [{ cars, seconds, line, win1, win2 }]   Returns { part, slow, fast, days } or null when there is too little to say.
export const MIN_DAYS = 12, MIN_GROWS = 10;
export function whatGrows(days) {
  const d = days.filter(ok).sort((a, b) => Number(b.seconds) - Number(a.seconds)), n = Math.floor(d.length / 3);
  if (d.length < MIN_DAYS) return null;
  const avg = (list, k) => list.reduce((a, x) => a + Number(x[k] || 0) * Number(x.cars), 0) / list.reduce((a, x) => a + Number(x.cars), 0);
  const [best] = ['line', 'win1', 'win2'].map(part => ({ part, slow: avg(d.slice(0, n), part), fast: avg(d.slice(-n), part), days: d.length })).sort((a, b) => (b.slow - b.fast) - (a.slow - a.fast));
  return best.slow - best.fast >= MIN_GROWS ? best : null;
}

// Rushes missing from one week for one store on a day other stores have: closed, or never reported. Yesterday does not count,
// it can still come in. have / anyone: Sets of 'YYYY-MM-DD|rush'.
export function missingRushes({ asOf, monday, have, anyone }) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const dt = isoAdd(monday, i);
    if (dt <= isoAdd(asOf, -2)) for (const rush of IDS) if (!have.has(`${dt}|${rush}`) && anyone.has(`${dt}|${rush}`)) out.push({ dt, rush });
  }
  return out;
}
