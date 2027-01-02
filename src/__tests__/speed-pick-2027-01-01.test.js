// @vitest-environment happy-dom
// @ts-nocheck
// The speed pick (one move a day, step 2, owner go 2027-01-01): the rule, the report reader, what gets saved, and who sees it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { pickSpeed, normalWeeks, isHolidayWeek, thanksgiving, isoAdd } from '../engine/speed-pick.js';
import { parseRushCsv, rushRange, picksFor, pickRow, pullRushes, savePicks, lateRushStores } from '../../scripts/lib/speed-rush-pull.mjs';

const data = vi.hoisted(() => ({ loadSpeedPicks: vi.fn(), setSpeedPicksOn: vi.fn() }));
vi.mock('../lib/speed-pick-data.js', () => data);
const { SpeedPickBlock, pickWords, groupPicks } = await import('../views/speed-pick-block.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const T = { 1: 120, 2: 150, 3: 180 };
const AS_OF = '2027-02-15'; // a Monday: the four normal weeks before it start Feb 8, Feb 1, Jan 25, Jan 18
const W = ['2027-02-08', '2027-02-01', '2027-01-25', '2027-01-18'];
// secs: { rush: one number for every week, or four numbers newest first }
const weeksOf = (secs, cars = { 1: 1000, 2: 1000, 3: 1000 }) => Object.fromEntries(W.map((m, i) => [m, Object.fromEntries([1, 2, 3].map(r => [r, { cars: cars[r], seconds: Array.isArray(secs[r]) ? secs[r][i] : secs[r], line: 50, win1: 20, win2: 90 }]))]));
const run = (secs, o = {}) => pickSpeed({ asOf: AS_OF, weeks: weeksOf(secs, o.cars), whole: new Set(W), targets: T, ...o });

describe('which weeks count', () => {
  it('skips the weeks with Thanksgiving, Christmas and New Year\'s Day', () => {
    expect(thanksgiving(2026)).toBe('2026-11-26');
    expect(thanksgiving(2027)).toBe('2027-11-25');
    expect(isHolidayWeek('2026-11-23')).toBe(true);
    expect(isHolidayWeek('2026-12-21')).toBe(true);
    expect(isHolidayWeek('2026-12-28')).toBe(true);
    expect(isHolidayWeek('2026-11-30')).toBe(false);
    expect(normalWeeks('2027-01-01').slice(0, 4)).toEqual(['2026-12-14', '2026-12-07', '2026-11-30', '2026-11-16']);
    expect(normalWeeks('2027-01-11').slice(0, 2)).toEqual(['2027-01-04', '2026-12-14']);
  });
  it('never counts the week that is still running', () => {
    expect(normalWeeks('2027-02-14')[0]).toBe('2027-02-01'); // Sunday
    expect(normalWeeks('2027-02-15')[0]).toBe('2027-02-08'); // Monday
  });
});

describe('the rule', () => {
  it('picks the rush with the most seconds over target times cars', () => {
    expect(run({ 1: 150, 2: 175, 3: 210 }, { cars: { 1: 1000, 2: 2000, 3: 900 } })).toMatchObject({ status: 'pick', reason: 'new', rush: 2, over: 25 });
  });
  it('needs at least 15 seconds over, and weighs the weeks by cars', () => {
    expect(run({ 1: 134, 2: 164, 3: 194 })).toMatchObject({ status: 'nothing', reason: 'near-target' });
    expect(run({ 1: 135, 2: 150, 3: 180 }).rush).toBe(1);
    const weeks = weeksOf({ 1: 120, 2: 150, 3: [180, 180, 180, 300] }); weeks[W[3]][3].cars = 100;
    expect(pickSpeed({ asOf: AS_OF, weeks, whole: new Set(W), targets: T }).reason).toBe('near-target'); // 183.9, not the plain average of 210
  });
  it('keeps the pick until that rush is at target two weeks in a row', () => {
    expect(run({ 1: 120, 2: 200, 3: [195, 195, 230, 230] }, { previous: 3, cars: { 1: 900, 2: 200, 3: 900 } })).toMatchObject({ rush: 3, reason: 'kept' });
    expect(run({ 1: 120, 2: 170, 3: [180, 200, 260, 260] }, { previous: 3 }).rush).toBe(3); // one good week is not two
    expect(run({ 1: 120, 2: 170, 3: [178, 180, 260, 260] }, { previous: 3 })).toMatchObject({ rush: 2, reason: 'new' });
  });
  it('moves when another rush has cost more two weeks in a row, not one', () => {
    expect(run({ 1: 120, 2: [200, 160, 160, 160], 3: [200, 220, 200, 200] }, { previous: 3 }).rush).toBe(3);
    expect(run({ 1: 120, 2: [220, 220, 180, 180], 3: [200, 200, 200, 200] }, { previous: 3 }).rush).toBe(2);
  });
  it('a pick is not dropped just for falling under 15 seconds over', () => {
    expect(run({ 1: 120, 2: 150, 3: 188 }, { previous: 3 })).toMatchObject({ rush: 3, reason: 'kept' });
  });
  it('late numbers: no pick from a partial week, then the week is skipped', () => {
    const secs = { 1: 150, 2: 175, 3: 260 }, whole = new Set(W.slice(1));
    for (const asOf of ['2027-02-15', '2027-02-21']) expect(pickSpeed({ asOf, weeks: weeksOf(secs), whole, targets: T, previous: 3 })).toMatchObject({ status: 'late', rush: null });
    const older = { ...weeksOf(secs), '2027-01-11': weeksOf(secs)[W[0]] };
    const r = pickSpeed({ asOf: '2027-02-22', weeks: { ...older, '2027-02-15': weeksOf(secs)[W[0]] }, whole: new Set([...whole, '2027-02-15', '2027-01-11']), targets: T });
    expect(r.status).toBe('pick');
    expect(r.weeks).toEqual(['2027-02-15', '2027-02-01', '2027-01-25', '2027-01-18']);
  });
  it('a store without four full weeks, or without a target, gets no pick', () => {
    expect(pickSpeed({ asOf: AS_OF, weeks: weeksOf({ 1: 200, 2: 200, 3: 300 }), whole: new Set(W.slice(0, 3)), targets: T }).reason).toBe('needs-four-weeks');
    expect(run({ 1: 200, 2: 200, 3: 300 }, { targets: { 1: 120, 2: null, 3: 180 } }).reason).toBe('no-target');
  });
});

const HEAD = 'Service Time Statistics\n\nColumns: Date (date)\nDate,Loc,Time Slice,DT GCs,DT Line Time,DT Win1 Time,DT Win2 Time,DT Parked Count,OEPE,OEPE W/O Parked';
describe('reading the report', () => {
  it('reads days and weeks by column name, and leaves out rows with no cars', () => {
    expect(parseRushCsv(`${HEAD}\n2027-02-08 - 2027-02-14,3708,5pm-7pm,700,60,20,90,140,190.5,170.25\n2027-02-08,3708,7am-9am,0,null,null,null,null,null,null`)).toEqual([
      { loc: '0003708', date: '2027-02-08', rush: 3, cars: 700, seconds: 170.25, seconds_total: 190.5, line_time: 60, win1_time: 20, win2_time: 90, parked_cars: 140 }]);
  });
  it('fails loudly if a column is renamed', () => {
    expect(() => parseRushCsv('Date,Loc,Time Slice,DT GCs\n2027-02-08,3708,5pm-7pm,7')).toThrow(/OEPE W\/O Parked/);
  });
  it('asks from a Monday to the last finished Sunday', () => {
    expect(rushRange('2027-02-14', 2)).toEqual({ start: '2027-02-01', lastSunday: '2027-02-14' });
    expect(rushRange('2027-02-15', 2)).toEqual({ start: '2027-02-01', lastSunday: '2027-02-14' });
  });
});

// A small stand-in for the database: enough of the query shape the job uses, and it records what is written.
function fakeDb(tables) {
  const writes = [];
  const from = t => {
    const q = { rows: [...(tables[t] || [])] };
    const api = {
      select: () => api, order: () => api, limit: () => api,
      eq: (k, v) => { q.rows = q.rows.filter(r => r[k] === undefined || r[k] === v); return api; },
      gte: (k, v) => { q.rows = q.rows.filter(r => r[k] >= v); return api; },
      lte: (k, v) => { q.rows = q.rows.filter(r => r[k] <= v); return api; },
      range: (a, b) => Promise.resolve({ data: q.rows.slice(a, b + 1), error: null }),
      upsert: (rows, o) => { writes.push({ t, rows, o }); return Promise.resolve({ error: null }); },
      then: (ok, no) => Promise.resolve({ data: q.rows, error: null }).then(ok, no),
    };
    return api;
  };
  return { from, writes };
}
const weekRows = (loc, secs) => W.flatMap((m, i) => [1, 2, 3].map(rush => ({ loc, week_start: m, rush, cars: 1000, seconds: secs[rush], line_time: 50, win1_time: 20, win2_time: 90 })));
const dayRows = (loc, skip = null) => W.flatMap(m => Array.from({ length: 7 }, (_, i) => isoAdd(m, i))).flatMap(dt => [1, 2, 3].map(rush => ({ loc, dt, rush, cars: 140 }))).filter(r => `${r.dt}|${r.rush}` !== skip);

describe('saving', () => {
  const tg = [{ loc: '3708', year: 2027, oepe_pk1: 120, oepe_pk2: 150, oepe_pk3: 180 }, { loc: '6972', year: 2027, oepe_pk1: 120, oepe_pk2: 150, oepe_pk3: 180 }];
  const secs = { 1: 125, 2: 155, 3: 230 };
  it('saves one row per store with the store, rush, weeks, numbers, target and rule version', async () => {
    const db = fakeDb({ yearly_targets: tg, speed_rush_days: [...dayRows('0003708'), ...dayRows('0006972', '2027-02-14|3')], speed_rush_weeks: [...weekRows('0003708', secs), ...weekRows('0006972', secs)] });
    const r = await savePicks({ db, asOf: AS_OF, stores: ['0003708', '0006972'] });
    expect(r).toEqual({ saved: 1, already: 0, late: ['0006972'] });
    const [{ rows, o, t }] = db.writes;
    expect(t).toBe('one_move_picks');
    expect(o.ignoreDuplicates).toBe(true);
    expect(rows[0]).toMatchObject({ loc: '0003708', pick_date: AS_OF, status: 'pick', rush: 3, seconds: 230, target: 180, weeks: W, rule_version: 'speed-1' });
    expect(rows[0].numbers[3].weekly).toHaveLength(4);
  });
  it('never saves a second pick for the same morning', async () => {
    const db = fakeDb({ yearly_targets: tg.slice(0, 1), speed_rush_days: dayRows('0003708'), speed_rush_weeks: weekRows('0003708', secs), one_move_picks: [{ loc: '0003708', pick_date: AS_OF, status: 'pick', rush: 2, kind: 'speed' }] });
    expect(await savePicks({ db, asOf: AS_OF, stores: ['0003708'] })).toMatchObject({ saved: 0, already: 1 });
    expect(db.writes).toEqual([]);
  });
  it('a closed store with a target gets no row', () => {
    expect(Object.keys(picksFor({ asOf: AS_OF, dayRows: [], weekRows: [], targets: {} }))).toEqual([]);
  });
  it('asks twice, in order, with the one sign-in it was given', async () => {
    const db = fakeDb({}), calls = [];
    const callTool = async (token, tool, a) => { calls.push([token, tool, a.dateAggregation, a.startDate, a.endDate, a.segmentBy]); return { content: [{ text: `${HEAD}\n2027-02-08,3708,5pm-7pm,700,60,20,90,140,190.5,170.25` }] }; };
    await pullRushes({ db, callTool, token: 'x', lastClosedISO: '2027-02-14' });
    expect(calls).toEqual([['x', 'post_queryReport', 'daily', '2027-02-01', '2027-02-14', 'peaks'], ['x', 'post_queryReport', 'weekly', '2027-02-01', '2027-02-14', 'peaks']]);
    expect(db.writes.map(w => w.t)).toEqual(['speed_rush_days', 'speed_rush_weeks']);
  });
  it('looks again each hour only for stores whose rushes are missing, and not when switched off', async () => {
    const rows = [1, 2, 3].map(rush => ({ loc: 'a', dt: '2027-02-14', rush })).concat({ loc: 'b', dt: '2027-02-14', rush: 1 });
    expect(await lateRushStores(fakeDb({ one_move_settings: [{ enabled: true }], speed_rush_days: rows }), '2027-02-14', ['a', 'b'])).toEqual(['b']);
    expect(await lateRushStores(fakeDb({ one_move_settings: [{ enabled: false }], speed_rush_days: rows }), '2027-02-14', ['a', 'b'])).toEqual([]);
  });
  it('the daily totals are saved before the rushes are asked for, and a failure there cannot stop them', () => {
    const src = readFileSync(process.cwd() + '/scripts/qsrsoft-mcp-pull.mjs', 'utf8');
    expect(src.indexOf("upsertRows('qsr_mcp_service_time_stats', serviceTimeRows)")).toBeLessThan(src.indexOf('await pullRushes('));
    expect(src).toMatch(/try \{\s+if \(await speedPickOn\(supabase\)\)/);
  });
});

describe('the database rules', () => {
  const sql = readFileSync(process.cwd() + '/supabase/schema-one-move-speed-picks-2027-01-01.sql', 'utf8');
  it('only the developer login reads, and saved picks are locked', () => {
    expect(sql).toMatch(/for select to authenticated using \(tenant_id = .+is_my_active_developer/);
    expect(sql).toContain('revoke all on public.%I from anon, authenticated');
    expect(sql).toContain('before update or delete on public.one_move_picks');
  });
});

describe('the screen', () => {
  let root, el;
  const pick = (loc, over, o = {}) => pickRow(loc, AS_OF, { status: 'pick', reason: 'new', rush: 3, seconds: 180 + over, target: 180, over, cars: 4000, weeks: W,
    rushes: { 3: { cars: 4000, seconds: 180 + over, target: 180, over, cost: over * 4000, parts: { line: 60, win1: 20, win2: 110 }, weekly: [{ week: W[0], cars: 1000, seconds: 200 }, { week: W[1], cars: 1000, seconds: 228 }] } }, ...o });
  const nothing = (loc, reason) => pickRow(loc, AS_OF, { status: 'nothing', reason, rush: null, weeks: [] });
  const now = new Date('2027-02-15T09:00:00');
  const show = async (state, props = {}) => { data.loadSpeedPicks.mockResolvedValue(state); await act(async () => { root.render(React.createElement(SpeedPickBlock, { now, ...props })); }); return el.textContent; };
  beforeEach(() => { el = document.createElement('div'); document.body.append(el); root = createRoot(el); data.setSpeedPicksOn.mockResolvedValue({ error: null }); });
  afterEach(async () => { await act(async () => root.unmount()); el.remove(); });

  it('says what to work on, biggest first, in plain words', async () => {
    const t = await show({ on: true, known: true, picks: [pick('0006972', 30), pick('0003708', 50), nothing('0035064', 'near-target'), nothing('0044689', 'needs-four-weeks')] });
    expect(t).toContain('Dinner is the rush to work on at 2 of 4 stores');
    expect([...el.querySelectorAll('[data-speed-pick]')].map(x => x.dataset.speedPick)).toEqual(['3708', '6972']);
    expect(t).toContain('230 seconds a car. The target is 180.');
    expect(t).toContain('200 seconds the week of Feb 8, 28 faster than the week of Feb 1.');
    expect(t).toContain('Most of the time goes to the second window: 110 seconds.');
    expect(t).toMatch(/close to target: .*Holdenville/);
    expect(t).toMatch(/Not enough to go on yet: .*Lindsay/);
  });
  it('shows five, then all', async () => {
    await show({ on: true, known: true, picks: ['0003708', '0005183', '0005985', '0006972', '0010422', '0010915', '0011657'].map((l, i) => pick(l, 20 + i)) });
    expect(el.querySelectorAll('[data-speed-pick]')).toHaveLength(5);
    await act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === 'Show all 7').click());
    expect(el.querySelectorAll('[data-speed-pick]')).toHaveLength(7);
  });
  it('an old pick is shown as late, never as today\'s', async () => {
    const t = await show({ on: true, known: true, picks: [{ ...pick('0003708', 50), pick_date: '2027-02-14' }] });
    expect(t).toContain('Today\u2019s numbers are late');
    expect(t).toMatch(/Numbers are late: .*Ardmore-Broadway/);
    expect(el.querySelector('[data-speed-pick]')).toBeNull();
    expect(groupPicks([{ ...pick('0003708', 50), pick_date: '2027-02-14' }], AS_OF).work).toEqual([]);
  });
  it('follows the store filter', async () => {
    await show({ on: true, known: true, picks: [pick('0006972', 30), pick('0003708', 50)] }, { activeLocs: ['6972'] });
    expect([...el.querySelectorAll('[data-speed-pick]')].map(x => x.dataset.speedPick)).toEqual(['6972']);
  });
  it('with no stores picked it shows none, not all', async () => {
    expect(await show({ on: true, known: true, picks: [pick('0003708', 50)] }, { activeLocs: [] })).toContain('No stores picked');
    expect(el.querySelector('[data-speed-pick]')).toBeNull();
  });
  it('the location picker on the screen is the one-button kind', () => {
    expect(readFileSync(process.cwd() + '/src/views/dt-speedofservice.js', 'utf8')).toContain("variant: 'checklist', multi: true, collapsed: true");
  });
  it('a login the database does not answer sees nothing', async () => {
    expect(await show({ on: false, known: false, picks: [] })).toBe('');
  });
  it('off hides the list and can be turned back on', async () => {
    expect(await show({ on: false, known: true, picks: [pick('0003708', 50)] })).toBe('The speed picks are off.Turn on');
    await act(async () => el.querySelector('button').click());
    expect(data.setSpeedPicksOn).toHaveBeenCalledWith(true);
  });
  it('a week at target says so', () => {
    const p = pick('0003708', 30); p.numbers[3].weekly[0].seconds = 179.6;
    expect(pickWords(p).trend).toBe('Hit the target the week of Feb 8: 180 seconds.');
  });
  it('DT Speed of Service shows it to the developer admin login only', () => {
    expect(readFileSync(process.cwd() + '/src/views/dt-speedofservice.js', 'utf8')).toContain("isDeveloper && userRole === 'admin' && h(SpeedPickBlock");
  });
});
