// @ts-nocheck
// Store problem days (utilities, power, outage, own store closed, winter storm) are not used as last year.
// Owner request 2026-12-29. See memory/finding-store-problem-days-forecast-2026-12-29.md.
import { describe, it, expect } from 'vitest';
import { forecastDay, fetchLY, fetchLYDate, fetchLYDates, fetchGC, isStoreProblemDay, getDOWTrend, bLocIdx } from '../engine/forecast.js';
import { orgEventsToDayMap } from '../engine/events-import.js';
import { EVENT_TYPES, STORE_PROBLEM_EVENT_TYPES } from '../constants.js';

const LOC = '3708';
const REF = new Date('2026-08-11T12:00:00'); // Tuesday, no holiday among its candidates
const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const key = d => d.toISOString().slice(0, 10);
const index = rows => { const i = {}; for (const r of rows) (i[r.loc + '_' + key(r.date)] ||= []).push(r); return i; };
// -364 is down 20%: bad for a forecast, but inside the normal spread of its peers.
const VALS = { '-364': 8000, '-357': 9800, '-371': 10200, '-378': 9000, '-350': 11000, '-385': 9500 };
const idxOf = vals => index(Object.entries(vals).map(([o, v]) => ({ loc: LOC, date: add(REF, +o), sales: v, gc: v / 10 })));
const tag = (offs, entry) => ({ [LOC]: Object.fromEntries(offs.map(o => [key(add(REF, o)), entry])) });

describe('which tags count as a store problem', () => {
  it('is exactly these five types, all of them real event types', () => {
    expect([...STORE_PROBLEM_EVENT_TYPES].sort()).toEqual(['outage', 'own_closure', 'power', 'utilities', 'winter_storm']);
    for (const t of STORE_PROBLEM_EVENT_TYPES) expect(EVENT_TYPES[t]).toBeTruthy();
  });
  it('reads single, multi-tag and combined entries, and ignores canceled ones', () => {
    const on = e => isStoreProblemDay(tag([-364], e), LOC, add(REF, -364));
    expect(on({ type: 'utilities' })).toBe(true);
    expect(on({ type: 'multi', tags: [{ type: 'school' }, { type: 'power' }] })).toBe(true);
    expect(on({ type: 'outage', status: 'canceled' })).toBe(false);
    expect(on({ type: 'x', tags: [{ type: 'outage' }], combinedEvents: [{ type: 'outage', status: 'canceled' }, { type: 'school' }] })).toBe(false);
    for (const t of ['school', 'sports', 'weather', 'hurricane', 'promo', 'tech', 'maintenance', 'comp_closure']) expect(on({ type: t }), t).toBe(false);
    expect(isStoreProblemDay(undefined, LOC, REF)).toBe(false);
  });
  it('covers every store a statewide winter storm lists, and no other', () => {
    const map = orgEventsToDayMap([{ id: 2, loc: '*STATE:OK*', dateStart: '2026-01-24', dateEnd: '2026-01-24', type: 'winter_storm', label: 'Storm', scope: 'state', scopeState: 'OK', scopeLocs: ['3708', '5985'], verification: 'Confirmed' }], () => '', {});
    const day = new Date('2026-01-24T12:00:00');
    expect(['3708', '5985', '6178'].map(l => isStoreProblemDay(map, l, day))).toEqual([true, true, false]);
  });
  it('reads a multi-day event exactly as the calendar stores it, for that store only', () => {
    const map = orgEventsToDayMap([{ id: 1, loc: LOC, dateStart: '2025-08-10', dateEnd: '2025-08-14', type: 'utilities', label: 'Water', scope: 'store', verification: 'Confirmed' }], () => '', {});
    expect(isStoreProblemDay(map, LOC, new Date('2025-08-12T12:00:00'))).toBe(true);
    expect(isStoreProblemDay(map, LOC, new Date('2025-08-15T12:00:00'))).toBe(false);
    expect(isStoreProblemDay(map, '5985', new Date('2025-08-12T12:00:00'))).toBe(false);
  });
});

describe('last year when the 52-week day was a store problem', () => {
  it('averages the same weekday one week either side, for sales and guest count, and names both days', () => {
    const idx = idxOf(VALS), ev = tag([-364], { type: 'utilities' });
    expect(fetchLY(idx, null, LOC, REF)).toBe(8000); // untagged: unchanged
    expect(fetchLY(idx, null, LOC, REF, ev)).toBe(10000);
    expect(fetchGC(idx, null, LOC, REF, ev)).toBe(1000);
    expect(fetchLYDates(idx, LOC, REF, ev).map(key)).toEqual([key(add(REF, -371)), key(add(REF, -357))]);
  });
  it('uses the one clean neighbour when the other was a problem day too', () => {
    expect(fetchLY(idxOf(VALS), null, LOC, REF, tag([-364, -357], { type: 'outage' }))).toBe(10200);
  });
  it('any other tag changes nothing', () => {
    const idx = idxOf(VALS);
    for (const t of ['school', 'hurricane', 'promo', 'tech']) expect(fetchLY(idx, null, LOC, REF, tag([-364], { type: t })), t).toBe(8000);
  });
  it('a problem on a fallback day alone does not disturb a clean 52-week day', () => {
    expect(fetchLY(idxOf(VALS), null, LOC, REF, tag([-357], { type: 'power' }))).toBe(8000);
    // Dropping the storm day from the peer group would make 9,000 look like an outlier here.
    const tight = idxOf({ '-364': 9000, '-357': 10000, '-371': 2500, '-378': 10050, '-350': 9950, '-385': 8900 });
    const ev = tag([-371], { type: 'winter_storm' });
    expect(fetchLY(tight, null, LOC, REF)).toBe(fetchLY(tight, null, LOC, REF, ev));
  });
  it('never falls back onto a problem day when the 52-week day is missing', () => {
    const { ['-364']: _gone, ...rest } = VALS;
    expect(fetchLY(idxOf(rest), null, LOC, REF)).toBe(9800);
    expect(fetchLY(idxOf(rest), null, LOC, REF, tag([-357], { type: 'winter_storm' }))).toBe(10200);
  });
  it('never leaves a store with no last-year number when every candidate is tagged', () => {
    const idx = idxOf(VALS), ev = tag([-364, -357, -371, -378, -350, -385, -343], { type: 'own_closure' });
    expect(fetchLY(idx, null, LOC, REF, ev)).toBe(8000);
    expect(key(fetchLYDate(idx, LOC, REF, ev))).toBe(key(add(REF, -364)));
  });
});

describe('the forecast itself', () => {
  // About $10,000 a day with a normal week-to-week swing, and a five-day problem a year before REF.
  const SWING = [1200, -1200, 0, 900, -700], rows = [];
  const bad = new Set([-366, -365, -364, -363, -362].map(o => key(add(REF, o))));
  for (let i = 800; i >= 1; i--) { const d = add(REF, -i); const s = bad.has(key(d)) ? 7500 : 10000 + SWING[Math.floor(i / 7) % 5]; rows.push({ loc: LOC, date: d, sales: s, gc: s / 10 }); }
  const ds = { loaded: true, laborRows: rows, laborIdx: index(rows), laborByLoc: bLocIdx(rows), targets: {}, lastActual: { [LOC]: add(REF, -1) } };
  const ev = { [LOC]: Object.fromEntries([...bad].map(k => [k, { type: 'utilities' }])) };
  const run = (model, userEvents) => forecastDay(LOC, REF, ds, { mode: 'Back Test', _userEvents: userEvents, tolerance: 5 }, null, {}, null, model);
  it.each(['dow', 'ae'])('%s stops inheriting the problem', model => {
    const before = run(model, {}), after = run(model, ev);
    expect(before.ly).toBe(7500);
    expect(after.ly).toBe(9850); // 10,900 the week before, 8,800 the week after
    expect(after.forecast).toBeGreaterThan(before.forecast * 1.03);
    if (model === 'dow') expect([before.lyGC, after.lyGC]).toEqual([750, 985]);
  });
  it('a problem day last year does not read as growth this year', () => {
    const idx = index([[-7, 10000], [-14, 10000], [-371, 8000], [-378, 10000]].map(([o, v]) => ({ loc: LOC, date: add(REF, o), sales: v })));
    expect(getDOWTrend(idx, LOC, REF, REF, 1, 2)).toBeCloseTo(0.125);
    expect(getDOWTrend(idx, LOC, REF, REF, 1, 2, tag([-371], { type: 'utilities' }))).toBe(0);
  });
});
