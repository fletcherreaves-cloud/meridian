// @ts-nocheck
// @vitest-environment happy-dom
// The Speed report (2027-01-02): same numbers as the picks, earlier weeks kept apart, off until it is turned on, and it never writes.
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => ({ picks: [], weeks: [], history: [], targets: {}, days: [], hours: [], saved: {}, writes: [] }));
vi.mock('../lib/speed-report-data.js', () => ({ loadSpeedReport: vi.fn(async () => ({ picks: data.picks, newest: '2027-01-02', weeks: data.weeks, history: data.history, lost: data.lost, targets: data.targets, error: data.error || null })), loadStoreDays: vi.fn(async () => ({ days: data.days, hours: data.hours })) }));
vi.mock('../lib/speed-pick-data.js', () => ({ loadSpeedPicks: vi.fn(async () => ({ on: true, known: true, picks: data.picks, newest: '2027-01-02', error: null })), loadRushDays: vi.fn(async () => []) }));
vi.mock('../lib/supabase.js', async o => ({ ...(await o()), loadUserSetting: vi.fn(async k => data.saved[k] ?? null), saveUserSetting: vi.fn(async (k, v) => { data.writes.push([k, v]); }), reportRuntimeError: vi.fn(async () => {}) }));

import { BIG, SWING, buildReport, byDay, compare, evaluate, people, slowPart, square, stance, trend, weeksBefore } from '../engine/speed-report.js';
import { isoAdd, pickSpeed } from '../engine/speed-pick.js';
import { HomeWithFrontPage, resetPeek } from '../views/front-page.js';
import { SpeedReport, cell, compareWords, moveWords } from '../views/speed-report.js';

const AS_OF = '2027-01-02', USED = ['2026-12-14', '2026-12-07', '2026-11-30', '2026-11-16'], BEFORE = ['2026-11-09', '2026-11-02', '2026-10-26', '2026-10-19'];
const T = { 1: 120, 2: 150, 3: 180 };
const wk = (loc, week, secs, cars = [100, 200, 50]) => [1, 2, 3].map(r => ({ loc, week_start: week, rush: r, cars: cars[r - 1], seconds: secs[r - 1], parked_cars: 10 }));
// A pick made by the real rule from the same rows, as the morning job saves it.
const pickOf = (loc, secs, cars) => {
  const weeks = {}; for (const w of USED) weeks[w] = Object.fromEntries(wk(loc, w, secs, cars).map(x => [x.rush, { cars: x.cars, seconds: x.seconds, line: 1, win1: 1, win2: 1 }]));
  const a = pickSpeed({ asOf: '2026-12-23', weeks, whole: new Set(USED), targets: T });
  return { loc, pick_date: AS_OF, status: a.status, rush: a.rush, seconds: a.seconds, target: a.target, weeks: a.weeks, numbers: { ...a.rushes, reason: a.reason } };
};
const A = '0005183', B = '0033704', C = '0035064';
beforeEach(() => {
  Object.assign(data, { error: null, lost: false, saved: {}, writes: [], days: [], hours: [], targets: { [A]: T, [B]: T, [C]: T } });
  data.picks = [pickOf(A, [130, 190, 300], [100, 200, 90]), pickOf(B, [125, 150, 310], [100, 200, 20]), pickOf(C, [118, 149, 181])];
  data.weeks = USED.flatMap(w => [...wk(A, w, [130, 190, 300], [100, 200, 90]), ...wk(B, w, [125, 150, 310], [100, 200, 20]), ...wk(C, w, [118, 149, 181])]);
  data.history = BEFORE.flatMap(w => [...wk(A, w, [130, 190, 240]), ...wk(B, w, [125, 150, 312]), ...wk(C, w, [118, 149, 179])]);
  localStorage.clear(); resetPeek();
});

describe('the numbers', () => {
  it('match the saved pick for every store and rush', () => {
    const rep = buildReport(data);
    for (const r of rep.rows) for (const k of [1, 2, 3]) { expect(r.rushes[k].seconds).toBeCloseTo(r.pick.numbers[k].seconds, 6); expect(r.rushes[k].target).toBe(r.pick.numbers[k].target); }
  });
  it('sorts by the furthest over target, and starts where the front page starts (most seconds times cars)', () => {
    const rep = buildReport(data);
    expect(rep.rows.map(r => r.loc)).toEqual([B, A, C]);
    expect([rep.first.loc, rep.first.rush]).toEqual([A, 3]);
  });
  it('uses the pick\u2019s own weeks, so an opening week the pick left out stays out', () => {
    data.picks[2] = { ...data.picks[2], status: 'nothing', rush: null, weeks: USED.slice(0, 3), numbers: { reason: 'needs-four-weeks' } };
    data.weeks = data.weeks.map(w => (w.loc === C && w.week_start === USED[3] ? { ...w, seconds: 999 } : w));
    const r = buildReport(data).rows.find(x => x.loc === C);
    expect(r.weeks).toHaveLength(3); expect(Math.round(r.rushes[3].seconds)).toBe(181); expect(r.rushes[3].target).toBe(180);
  });
  it('a store with a day missing falls back to its full weeks without that one', () => {
    data.picks[2] = { ...data.picks[2], status: 'nothing', rush: null, weeks: [USED[0]], numbers: { reason: 'day-missing', missing: [{ dt: '2026-12-16', rush: 3 }] } };
    expect(buildReport(data).rows.find(x => x.loc === C).weeks).toEqual(['2026-11-09', '2026-11-16', '2026-11-30', '2026-12-07']);
  });
  it('the picks\u2019 table wins where both have a week', () => {
    data.history.push(...wk(A, USED[0], [1, 1, 1]));
    expect(Math.round(buildReport(data).rows.find(x => x.loc === A).rushes[3].seconds)).toBe(300);
  });
});

describe('against itself and the others', () => {
  it('own trend is the four normal weeks before, and it says so when there is no history', () => {
    const rep = buildReport(data), c = compare(rep, A, 3, [A, B]);
    expect(c.before).toEqual([...BEFORE].sort()); expect(Math.round(c.own)).toBe(240); expect(c.patchCount).toBe(1);
    expect(compareWords(c, 'own', 'Chickasha', 3)).toContain('60 seconds slower'); expect(compareWords(c, 'own', 'Chickasha', 3)).toContain('more than usual, but it could still be chance');
    const bare = buildReport({ ...data, history: [] }), n = compare(bare, A, 3, []);
    for (const way of ['own', 'lastYear']) expect(compareWords(n, way, 'Chickasha', 3)).toContain('Not enough history yet');
    expect(evaluate(bare, A, 3).verdict).toBe('none');
  });
  it('last year is the same weeks, 364 days back', () => {
    data.history.push(...USED.flatMap(w => wk(A, isoAdd(w, -364), [100, 100, 250])));
    expect(Math.round(compare(buildReport(data), A, 3, []).lastYear)).toBe(250);
  });
  it('calls a change real only past the usual gap to the other stores', () => {
    const rep = buildReport(data), e = evaluate(rep, A, 3);
    expect(e.mine).toBe(60); expect(e.verdict).toBe('worse'); expect(Math.abs(e.gap)).toBeGreaterThan(BIG[3]);
    expect(evaluate(rep, C, 1).verdict).toBe('unclear');
  });
  it('the small chart marks the report\u2019s weeks, the weeks before and the holiday weeks', () => {
    data.weeks.push(...wk(A, '2026-12-21', [100, 100, 100]), ...wk(A, '2026-11-23', [100, 100, 100]));
    const t = trend(buildReport(data), A, 3);
    expect(t).toHaveLength(12); expect(t.filter(w => w.used)).toHaveLength(4); expect(t.filter(w => w.before)).toHaveLength(4); expect(t.filter(w => w.holiday).map(w => w.week)).toEqual(['2026-11-23', '2026-12-21']);
  });
});

describe('one square in each view', () => {
  const at = (rep, loc) => rep.rows.find(r => r.loc === loc);
  it('against target is seconds over; own trend is the same change Evaluate uses', () => {
    const rep = buildReport(data);
    expect([1, 2, 3].map(k => square(at(rep, A), k, 'target'))).toEqual([10, 40, 120]);
    expect([1, 2, 3].map(k => square(at(rep, A), k, 'own'))).toEqual([0, 0, 60]);
    for (const r of rep.rows) for (const k of [1, 2, 3]) expect(square(r, k, 'own')).toBe(evaluate(rep, r.loc, k).mine);
  });
  it('last year is the same four weeks 364 days back, and a store without them has no number, never zero', () => {
    data.history.push(...USED.flatMap(w => wk(A, isoAdd(w, -364), [100, 190, 330])));
    const rep = buildReport(data);
    expect([1, 2, 3].map(k => square(at(rep, A), k, 'lastYear'))).toEqual([30, 0, -30]);
    expect(square(at(rep, B), 3, 'lastYear')).toBe(null);
    expect(square(at(buildReport({ ...data, history: [] }), A), 3, 'own')).toBe(null);
  });
});

describe('color in each view', () => { // read from cell() itself: happy-dom can't keep a mixed color
  const tone = (rep, loc, k, view) => cell(rep.rows.find(r => r.loc === loc), k, view).style.background;
  it('own trend marks faster and slower apart, only past the limit; last year is one color whatever the change', () => {
    for (const w of data.history) if (w.loc === B && w.rush === 1) w.seconds = 125 + SWING[1];
    data.history.push(...USED.flatMap(w => wk(A, isoAdd(w, -364), [330, 190, 100])));
    const rep = buildReport(data), slow = tone(rep, A, 3, 'own'), fast = tone(rep, B, 1, 'own'), usual = tone(rep, B, 3, 'own');
    expect(fast).toContain('--good'); expect(new Set([slow, fast, usual]).size).toBe(3); expect(tone(rep, A, 1, 'own')).toBe(usual);
    expect([1, 2, 3].map(k => tone(rep, A, k, 'lastYear'))).toEqual([usual, usual, usual]);
  });
});

describe('days and people', () => {
  it('averages a day of the week by car', () => {
    const d = [{ dt: '2026-12-14', rush: 3, cars: 10, seconds: 100 }, { dt: '2026-12-07', rush: 3, cars: 30, seconds: 200 }, { dt: '2026-11-23', rush: 3, cars: 99, seconds: 999 }];
    expect(byDay(d, 3, USED)[0]).toBe(175);
  });
  it('people: below zero is short, a missing punch is left out, and only the rush\u2019s hours count', () => {
    const h = (hour, diff, missing = false) => ({ dt: '2026-12-15', hour, diff, missing });
    const p = people([h(17, -4), h(18, -2), h(18, 90, true), h(19, 50)], 3, USED);
    expect(p.avg).toBe(-3); expect(p.byDay[1]).toBe(-3); expect(p.byDay[0]).toBe(null);
  });
});

describe('the suggested move', () => {
  const words = (loc, rush, g, pp) => { const rep = buildReport(data); return moveWords(rep, rep.rows.find(r => r.loc === loc), rush, g, pp); };
  it('works the store\u2019s own pick, and points to it from another slow rush', () => {
    const m = words(A, 3, { part: 'win2', slow: 200, fast: 100 }, { avg: -3 });
    expect(m.title).toContain('kitchen'); expect(m.why).toContain('3 people short'); expect(m.done).toBe('Dinner is at 180 two weeks in a row.');
    expect(words(A, 2).title).toBe('Work on dinner here first');
  });
  it('leaves a rush alone at target, and holds after a good newest week', () => {
    expect(words(C, 1).title).toBe('Leave breakfast alone');
    data.picks[0].numbers[3].weekly[0].seconds = 185;
    expect(stance(buildReport(data), A, 3).kind).toBe('hold'); expect(words(A, 3).title).toContain('Don\u2019t change dinner again yet');
  });
  it('names the part of the wait by the picks\u2019 own rule', () => {
    const days = Array.from({ length: 14 }, (_, i) => ({ dt: isoAdd('2026-12-07', i), rush: 3, cars: 10, seconds: 200 + i * 10, line_time: 50, win1_time: 20, win2_time: 100 + i * 10 }));
    expect(slowPart(days, 3, USED).part).toBe('win2');
  });
});

describe('on the front page', () => {
  let root, el; const nav = vi.fn();
  const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)); }); };
  const mount = async () => { el = document.createElement('div'); document.body.append(el); root = createRoot(el); await act(async () => { root.render(React.createElement(HomeWithFrontPage, { full: 'FULL HOME', userName: 'Pat Owner', onNav: nav, now: new Date('2027-01-02T10:00:00') })); }); await settle(); };
  const tap = async t => { const b = [...el.querySelectorAll('button')].find(x => x.textContent === t); expect(b, t).toBeTruthy(); await act(async () => { b.click(); }); await settle(); };
  beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; nav.mockClear(); });
  afterEach(async () => { await act(async () => root.unmount()); el.remove(); });

  it('is off to begin with: the old link still opens the old screen', async () => {
    await mount(); expect(el.querySelector('[data-speed-report]')).toBe(null);
    await tap('Show me why'); await tap('Open the full speed report');
    expect(nav).toHaveBeenCalledWith('dt-sos'); expect(data.writes).toEqual([]);
  });
  it('turned on, the link opens the report at the store and rush, and nothing but the switch is saved', async () => {
    data.saved.speed_report = { on: true }; await mount();
    await tap('Show me why'); await tap('Open the full speed report');
    expect(nav).not.toHaveBeenCalled();
    const why = el.querySelector('[data-why]'); expect([why.dataset.why, why.dataset.rush]).toEqual(['5183', '3']);
    expect(el.querySelector('[data-reveal]').textContent).toContain('Dinner at Chickasha matters most.');
    const cell = el.querySelector('[data-cell="33704|3"]'); expect(cell.textContent).toBe('+130'); await act(async () => { cell.click(); }); await settle();
    expect(el.querySelector('[data-why]').dataset.why).toBe('33704'); expect(data.writes).toEqual([]);
    await tap('Turn this report off'); expect(data.writes).toEqual([['speed_report', { on: false }]]); expect(el.querySelector('[data-speed-report]')).toBe(null); expect(el.querySelector('[data-front-page]')).toBeTruthy();
  });
  it('goes back to the front page, opens the old screen, and says so when the numbers can\u2019t be read', async () => {
    data.error = 'no connection'; await mount(); await tap('Try the new speed report');
    expect(data.writes).toEqual([['speed_report', { on: true }]]); expect(el.textContent).toContain('no connection');
    await tap('Open today\u2019s speed screen'); expect(nav).toHaveBeenCalledWith('dt-sos');
    await tap('Back to the front page'); expect(el.querySelector('[data-speed-report]')).toBe(null);
  });
});

describe('the map: three views and one Location button', () => {
  let root, el, writes;
  const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)); }); };
  const mount = async (props = {}) => { el = document.createElement('div'); document.body.append(el); root = createRoot(el); await act(async () => { root.render(React.createElement(SpeedReport, { now: new Date('2027-01-02T10:00:00'), onBack() {}, onOld() {}, onOff() {}, ...props })); }); await settle(); };
  const press = async b => { await act(async () => { b.click(); }); await settle(); };
  const byText = (t, from = el) => { const b = [...from.querySelectorAll('button')].find(x => x.textContent.includes(t)); expect(b, t).toBeTruthy(); return b; };
  const view = t => press(byText(t, el.querySelector('[aria-label="Show the map as"]')));
  const cells = () => Object.fromEntries([...el.querySelectorAll('[data-cell]')].map(c => [c.dataset.cell, c.textContent]));
  const cellOf = id => el.querySelector(`[data-cell="${id}"]`);
  const stores = () => [...el.querySelectorAll('[data-row]')].map(r => r.dataset.row);
  const choose = async t => { await press(el.querySelector('[data-location-trigger]')); await press(byText(t, document.querySelector('[data-location-popover]'))); };
  beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers({ now: new Date('2027-01-02T10:00:00'), toFake: ['Date'] }); writes = data.writes.length; });
  afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.useRealTimers(); expect(data.writes).toHaveLength(writes); });

  it('opens on Against target, all stores, with the map it always had', async () => {
    await mount();
    expect(el.querySelector('[aria-label="Show the map as"] [aria-pressed="true"]').textContent).toBe('Against target');
    expect(el.querySelector('[data-location-trigger]').textContent).toContain('All stores');
    expect(el.querySelector('[data-map]').textContent).toContain('Seconds over targetLocation');
    expect(el.querySelector('[data-view-words]').textContent).toBe('Green is at target. The stronger the square, the further over. Tap one for the reason. Weeks of Nov 16, Nov 30, Dec 7 and Dec 14.');
    expect(stores()).toEqual(['33704', '5183', '35064']);
    expect(cells()).toEqual({ '33704|1': '+5', '33704|2': '0', '33704|3': '+130', '5183|1': '+10', '5183|2': '+40', '5183|3': '+120', '35064|1': '\u22122', '35064|2': '\u22121', '35064|3': '+1' });
  });
  it('Own trend: seconds against its own weeks before, a word past the limit, and Too new without them', async () => {
    data.history = data.history.filter(w => w.loc !== C).map(w => (w.loc === B && w.rush === 1 ? { ...w, seconds: 125 + SWING[1] } : w));
    await mount(); await view('Own trend');
    expect(cells()).toMatchObject({ '5183|1': '0', '5183|3': '+60slower', '33704|1': '\u221225faster', '33704|3': '\u22122', '35064|1': 'Too new', '35064|3': 'Too new' });
    expect(cellOf('5183|3').getAttribute('aria-label')).toContain('60 seconds slower than its own normal weeks before, more than usual');
    expect(stores()).toEqual(['33704', '5183', '35064']); // same order as Against target
    await press(cellOf('5183|3')); expect(el.querySelector('[data-compare]').dataset.compare).toBe('own');
    await view('Against target'); expect(cells()['5183|3']).toBe('+120');
  });
  it('Last year: plain seconds in one color, with no verdict however big the change', async () => {
    data.history.push(...USED.flatMap(w => [...wk(A, isoAdd(w, -364), [330, 190, 100]), ...wk(B, isoAdd(w, -364), [125, 150, 310])]));
    await mount(); await view('Last year');
    expect(cells()).toEqual({ '33704|1': '0', '33704|2': '0', '33704|3': '0', '5183|1': '\u2212200', '5183|2': '0', '5183|3': '+200', '35064|1': 'Too new', '35064|2': 'Too new', '35064|3': 'Too new' });
    expect(cellOf('5183|3').getAttribute('aria-label')).toMatch(/200 seconds slower than the same weeks last year$/);
    await press(cellOf('5183|3')); const says = el.querySelector('[data-compare="lastYear"]').textContent;
    expect(says).toBe('200 seconds slower than the same weeks last year: 300 now, 100 then.');
  });
  it('when the earlier weeks fail to load it says so, and calls no store too new', async () => {
    data.history = []; data.lost = true; await mount(); await view('Own trend');
    expect(el.querySelector('[data-lost]')).toBeTruthy(); expect(el.textContent).not.toMatch(/Too new(?! *\.)/); expect(cells()['5183|3']).toBe('\u2013');
  });
  it('one store shows its three rushes, in every view and in the table, and All Locations brings the rest back', async () => {
    await mount(); await choose('Chickasha');
    expect(stores()).toEqual(['5183']); expect(Object.keys(cells())).toEqual(['5183|1', '5183|2', '5183|3']);
    const why = el.querySelector('[data-why]'); expect([why.dataset.why, why.dataset.rush]).toEqual(['5183', '3']);
    await view('Own trend'); expect(cells()).toEqual({ '5183|1': '0', '5183|2': '0', '5183|3': '+60slower' });
    await press(byText('Every number')); expect(el.querySelectorAll('[data-numbers] tbody tr')).toHaveLength(1);
    await choose('All Locations'); expect(stores()).toHaveLength(3); expect(el.querySelectorAll('[data-numbers] tbody tr')).toHaveLength(3);
  });
  it('opened from the front page at a store: that square is open, the others are still there', async () => {
    await mount({ loc: '33704', rush: 3 });
    const why = el.querySelector('[data-why]'); expect([why.dataset.why, why.dataset.rush]).toEqual(['33704', '3']); expect(stores()).toHaveLength(3);
  });
  it('Show me why leaves the one store for the one it names', async () => {
    await mount(); await choose('35064'); expect(stores()).toEqual(['35064']);
    await press(byText('Show me why')); expect(stores()).toHaveLength(3); expect(el.querySelector('[data-why]').dataset.why).toBe('5183');
  });
  it('a change past the limit is not called proof, either way', async () => {
    await mount({ loc: A, rush: 3 }); const e = () => el.querySelector('[data-evaluate]');
    expect(e().dataset.evaluate).toBe('worse'); expect(e().textContent).toContain('Moved more than usual next to the other stores, for the worse. It could still be chance, so check the next four weeks.'); expect(e().textContent).toContain('About 1 square in 10');
    for (const w of data.history) if (w.loc === B && w.rush === 3) w.seconds = 400;
    await act(async () => root.unmount()); el.remove(); await mount({ loc: B, rush: 3 });
    expect(e().dataset.evaluate).toBe('better'); expect(e().textContent).toContain('Moved more than usual next to the other stores, for the better. It could still be chance, so check the next four weeks before passing it on.');
  });
});

describe('kept apart', () => {
  const src = f => readFileSync(process.cwd() + f, 'utf8');
  it('the picks and their morning job never read the earlier weeks', () => { for (const f of ['/scripts/lib/speed-rush-pull.mjs', '/src/engine/speed-pick.js', '/src/lib/speed-pick-data.js', '/src/engine/front-page.js']) expect(src(f)).not.toContain('speed_rush_history'); });
  it('the report only reads', () => { const s = src('/src/lib/speed-report-data.js'); for (const w of ['.insert(', '.upsert(', '.update(', '.delete(', '.rpc(']) expect(s).not.toContain(w); });
  it('nothing on it claims a cause', () => { const s = src('/src/views/speed-report.js'); for (const w of ['not the season', 'it\\u2019s this store', 'what changed', 'usually moves']) expect(s).not.toContain(w); });
  it('nothing on it is smaller than 13 pixels', () => { expect([...src('/src/views/speed-report.js').matchAll(/fontSize: (\d+(\.\d+)?)/g)].filter(m => Number(m[1]) < 13)).toEqual([]); });
});
