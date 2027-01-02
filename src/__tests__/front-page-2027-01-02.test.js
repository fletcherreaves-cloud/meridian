// @vitest-environment happy-dom
// @ts-nocheck
// The owner's front page (one move a day, step 3, owner go 2027-01-01): every store in one pile, who to thank, and who sees it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { sortStores, slowElsewhere, whoToThank, growsFor } from '../engine/front-page.js';
import { isoAdd } from '../engine/speed-pick.js';

const data = vi.hoisted(() => ({ loadSpeedPicks: vi.fn(), loadRushDays: vi.fn(), setSpeedPicksOn: vi.fn() }));
const db = vi.hoisted(() => ({ loadUserSetting: vi.fn(), saveUserSetting: vi.fn(), reportRuntimeError: vi.fn() }));
vi.mock('../lib/speed-pick-data.js', () => data);
vi.mock('../lib/supabase.js', () => db);
const { FrontPage, HomeWithFrontPage, resetPeek } = await import('../views/front-page.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const TODAY = '2027-02-15', now = new Date('2027-02-15T09:00:00'), W = ['2027-02-08', '2027-02-01', '2027-01-25', '2027-01-18'];
// cost decides the order; last is the newest full week
const pick = (loc, last, cost = 1000, o = {}) => ({ loc, pick_date: TODAY, status: 'pick', rush: 3, seconds: 230, target: 180, weeks: W,
  numbers: { 1: { target: 120 }, 2: { target: 150 }, 3: { target: 180, cost, grows: { part: 'line', slow: 95.2, fast: 41, days: 28 }, weekly: [last, 240, 235, 250].map((seconds, i) => ({ week: W[i], cars: 900, seconds })) } }, ...o });
const nothing = (loc, reason, o = {}) => ({ loc, pick_date: TODAY, status: 'nothing', rush: null, weeks: [], numbers: { reason }, ...o });
const state = (picks, o = {}) => ({ on: true, known: true, picks, newest: TODAY, error: null, ...o });
const ALL = [pick('0003708', 210, 500), pick('0005183', 260, 9000), pick('0006972', 194, 8000), nothing('0035064', 'near-target'), nothing('0044689', 'needs-four-weeks'), pick('0005985', 220, 700, { pick_date: '2027-02-14' })];
// n days ending yesterday, one rush, hit or miss
const run = (marks, { loc = '0037566', rush = 3, hit = 150, miss = 290, parked = 0, end = TODAY } = {}) => marks.map((ok, i) => ({ loc, rush, dt: isoAdd(end, i - marks.length), cars: 60, seconds: ok ? hit : miss, seconds_total: (ok ? hit : miss) + (ok ? parked : 0) }));
const of = (n, v) => Array(n).fill(v);

describe('sorting the stores', () => {
  it('puts every store in exactly one pile', () => {
    const g = sortStores(ALL, TODAY);
    expect(g.work.map(p => p.loc)).toEqual(['0005183', '0003708']); // biggest cost first
    expect(g.hold.map(p => p.loc)).toEqual(['0006972']); // 14 over in its newest week: change nothing
    expect(g.near.map(p => p.loc)).toEqual(['0035064']);
    expect(g.unknown.map(p => p.loc)).toEqual(['0044689']);
    expect(g.late.map(p => p.loc)).toEqual(['0005985']);
    expect(g.work.length + g.hold.length + g.near.length + g.unknown.length + g.late.length).toBe(g.total);
  });
  it('15 over is still work, 14 is not', () => {
    expect(sortStores([pick('0003708', 195)], TODAY).work).toHaveLength(1);
    expect(sortStores([pick('0003708', 194.4)], TODAY).hold).toHaveLength(1);
  });
});

describe('another rush running slow', () => {
  const other = (over = {}, p = pick('0037566', 170)) => ({ ...p, numbers: { ...p.numbers, 1: { target: 145, weekly: [{ week: W[0], seconds: 150 }] }, 2: { target: 185, weekly: [{ week: W[0], seconds: 160 }] }, ...over } });
  const at = (seconds, target = 145, week = W[0]) => ({ target, weekly: [{ week, seconds }] });
  it('names it at 15 over, not at 14', () => {
    expect(slowElsewhere(other({ 1: at(160) }))).toMatchObject({ rush: 1, over: 15 });
    expect(slowElsewhere(other({ 1: at(159) }))).toBeNull();
    expect(slowElsewhere(other({ 1: at(186.5) }))).toMatchObject({ rush: 1, over: 42 });
  });
  it('names the one further over, and never the pick itself', () => {
    expect(slowElsewhere(other({ 1: at(165), 2: at(240, 185) }))).toMatchObject({ rush: 2, over: 55 });
    expect(slowElsewhere(other({}, pick('0037566', 300)))).toBeNull();
  });
  it('skips a rush with no target, no number, or only another week', () => {
    expect(slowElsewhere(other({ 1: { weekly: [{ week: W[0], seconds: 300 }] }, 2: { target: 185 } }))).toBeNull();
    expect(slowElsewhere(other({ 1: at(0), 2: at(300, 185, W[1]) }))).toBeNull();
    expect(slowElsewhere(nothing('0044689', 'needs-four-weeks'))).toBeNull();
  });
  it('a store with no pick has all three checked', () => {
    expect(slowElsewhere(nothing('0035064', 'near-target', { numbers: { reason: 'near-target', 1: at(120), 2: at(203, 185), 3: at(150, 150) } }))).toMatchObject({ rush: 2, over: 18 });
  });
});

describe('who to thank', () => {
  const who = [pick('0037566', 190)];
  it('a rush that turned around and held two weeks', () => {
    const t = whoToThank(who, run([...of(20, false), ...of(16, true)]), TODAY);
    expect(t).toMatchObject({ loc: '0037566', rush: 3, since: isoAdd(TODAY, -16), before: [0, 20], after: [16, 16] });
  });
  it('not for thirteen good days, and not for a store that was always good', () => {
    expect(whoToThank(who, run([...of(25, false), ...of(13, true)]), TODAY)).toBeNull();
    expect(whoToThank(who, run(of(40, true)), TODAY)).toBeNull();
  });
  it('not when the cars were only parked', () => {
    expect(whoToThank(who, run([...of(20, false), ...of(16, true)], { parked: 130 }), TODAY)).toBeNull();
  });
  it('not for holiday weeks alone', () => {
    expect(whoToThank(who, run([...of(20, false), ...of(14, true)], { end: '2027-01-03' }), '2027-01-03')).toBeNull();
  });
  it('a small change is not a turnaround', () => {
    expect(whoToThank(who, run([...of(20, false), ...of(16, true)], { hit: 179, miss: 185 }), TODAY)).toBeNull();
  });
});

describe('what grows on slow days', () => {
  it('uses the saved answer, even when that is "nothing stands out"', () => {
    const p = pick('0003708', 210); expect(growsFor(p, [])).toBe(p.numbers[3].grows);
    p.numbers[3].grows = null; expect(growsFor(p, run(of(20, true)))).toBeNull();
  });
  it('works it out from the days for a pick saved before that was kept', () => {
    const p = pick('0003708', 210); delete p.numbers[3].grows;
    const days = Array.from({ length: 28 }, (_, i) => ({ loc: p.loc, rush: 3, dt: isoAdd(W[3], i), cars: 60, seconds: 150 + i * 5, line_time: 60 + i * 5, win1_time: 30, win2_time: 60 }));
    expect(growsFor(p, days)).toMatchObject({ part: 'line', days: 28 });
    expect(growsFor(p, days.map(d => ({ ...d, loc: '0009999' })))).toBeNull();
  });
});

describe('the page', () => {
  let root, el;
  const nav = vi.fn(), full = vi.fn();
  const draw = async node => { await act(async () => { root.render(node); }); return el.textContent; };
  const show = (s, days = []) => { data.loadSpeedPicks.mockResolvedValue(s); data.loadRushDays.mockResolvedValue(days); return draw(React.createElement(FrontPage, { userName: 'Sam Example', onNav: nav, onFull: full, now })); };
  const press = async t => act(async () => [...el.querySelectorAll('button')].find(b => b.textContent === t).click());
  beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); resetPeek(); db.loadUserSetting.mockResolvedValue(null); db.saveUserSetting.mockResolvedValue(); el = document.createElement('div'); document.body.append(el); root = createRoot(el); });
  afterEach(async () => { await act(async () => root.unmount()); el.remove(); });

  it('opens on one move, then the rest', async () => {
    const t = await show(state(ALL));
    expect(t).toContain('Good morning, Sam');
    expect(t).toContain('Ask what Chickasha is changing at dinner');
    expect(t).toContain('about 230 seconds after they order. The target is 180. The week of Feb 8 was worse, at 260.');
    expect(t).toContain('dinner is at 180 two weeks in a row. Check back here to see the progress.'); expect(t).not.toContain('Meridian');
    expect(t).toContain('1 more to work on');
    expect(t).toContain('Dinner at 3 of the 3 stores with a move');
    expect(t).toMatch(/Ardmore-Broadway.*\+30sec over/);
    expect(t).toContain('Leave these alone today: 2');
    expect(t).toMatch(/Ada.*Dinner 194, target 180/);
    expect(t).toContain('Holdenville doesn\u2019t need a move');
    expect(t).toContain('Lindsay: a pick needs four full weeks');
    expect(t).toContain('Durant: today\u2019s numbers aren\u2019t in yet');
    expect(t).toContain('That\u2019s all 6.');
    expect(t).not.toMatch(/last week|\d{4,5} —/);
  });
  it('shows why, and opens the speed report', async () => {
    await show(state(ALL)); await press('Show me why');
    const w = el.querySelector('[data-why="5183"]');
    expect(w.textContent).toContain('grows the most: 95 seconds on slow days, 41 on fast ones');
    expect(w.querySelector('[role=img]').getAttribute('aria-label')).toBe('week of Jan 18: 250 seconds, week of Jan 25: 235 seconds, week of Feb 1: 240 seconds, week of Feb 8: 260 seconds');
    await press('Open the full speed report'); expect(nav).toHaveBeenCalledWith('dt-sos');
    await act(async () => el.querySelector('[data-hold="6972"]').click());
    expect(el.querySelector('[data-why="5183"]')).toBeNull(); expect(el.querySelector('[data-why="6972"]')).not.toBeNull();
  });
  it('thanks a store only when the days say so', async () => {
    expect(await show(state([...ALL, pick('0037566', 150)]), run([...of(20, false), ...of(16, true)]))).toMatch(/Thank Mossy Head, and ask what changed around January 30Before that, 0 of 20 dinner rushes hit the target\. Since then, 16 of 16 have/);
  });
  it('still works when the days cannot be read', async () => {
    data.loadSpeedPicks.mockResolvedValue(state(ALL)); data.loadRushDays.mockRejectedValue(new Error('x'));
    expect(await draw(React.createElement(FrontPage, { onNav: nav, onFull: full, now }))).toContain('Ask what Chickasha');
    expect(el.querySelector('[data-thank]')).toBeNull();
  });
  it('shows four, then all', async () => {
    await show(state(['0003708', '0005183', '0005985', '0006972', '0010422', '0010915', '0011657'].map((l, i) => pick(l, 210, 1000 - i))));
    expect(el.querySelectorAll('[data-store]')).toHaveLength(4);
    await press('Show all 6'); expect(el.querySelectorAll('[data-store]')).toHaveLength(6);
  });
  it('uses two columns when there is room, and one when there is not', async () => {
    const many = [...['0003708', '0005183', '0005985', '0010422', '0010915', '0011657', '0013113', '0020475', '0029760'].map((l, i) => pick(l, 210, 1000 - i)), nothing('0035064', 'near-target'), nothing('0044689', 'needs-four-weeks')];
    let width = 1028; const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    const wide = await show(state(many));
    const left = el.querySelector('[data-left]'), right = el.querySelector('[data-right]');
    expect(left.querySelector('[data-lead]')).not.toBeNull(); expect(left.querySelectorAll('[data-store]')).toHaveLength(7);
    expect(right.textContent).toContain('Leave these alone today'); expect(right.textContent).toContain('What we don\u2019t know yet'); expect(right.querySelector('[data-store]')).toBeNull();
    await act(async () => root.unmount()); root = createRoot(el); width = 358;
    const phone = await show(state(many));
    expect(el.querySelector('[data-left]')).toBeNull(); expect(el.querySelectorAll('[data-store]')).toHaveLength(4);
    for (const t of ['Start here', 'Leave these alone today: 1', 'That\u2019s all 11.']) { expect(wide).toContain(t); expect(phone).toContain(t); }
    await act(async () => root.unmount()); root = createRoot(el); width = 1400;
    await show(state(many.slice(0, 3))); expect(el.querySelector('[data-left]')).toBeNull(); // nothing for a second column
    spy.mockRestore();
  });
  it('a good dinner does not hide a slow breakfast', async () => {
    const b = pick('0037566', 170); b.numbers[1] = { target: 145, weekly: [{ week: W[0], seconds: 187 }] };
    const near = nothing('0035064', 'near-target', { numbers: { reason: 'near-target', 2: { target: 185, weekly: [{ week: W[0], seconds: 203 }] } } });
    const t = await show(state([pick('0005183', 260), b, pick('0006972', 190), near, nothing('0035242', 'near-target')]));
    expect(el.querySelector('[data-hold="37566"]').textContent).toContain('Breakfast is 42 over');
    expect(el.querySelector('[data-hold="6972"] [data-slow]')).toBeNull();
    expect(t).toContain('2 had a good week of Feb 8 at the rush you\u2019re working on'); expect(t).toContain('1 has another rush running slow.');
    expect(el.querySelector('[data-near]').textContent).toBe('Cottondale doesn\u2019t need a move. Every rush is close to target.');
    expect(el.querySelector('[data-near-slow="35064"]').textContent).toBe('Holdenville has no pick, but lunch was 18 over in the week of Feb 8.');
  });
  it('a quiet day says so', async () => {
    const t = await show(state([pick('0006972', 190), nothing('0035064', 'near-target')]));
    expect(t).toContain('No store needs a push today'); expect(t).not.toContain('Start here');
  });
  it('never shows yesterday as today, and says when the picks are off or unreadable', async () => {
    expect(await show(state(ALL.map(p => ({ ...p, pick_date: '2027-02-14' }))))).toContain('Today\u2019s picks aren\u2019t in yet');
    expect(el.querySelector('[data-lead]')).toBeNull();
    await act(async () => root.unmount()); root = createRoot(el);
    expect(await show(state([], { on: false }))).toContain('The speed picks are off');
    await act(async () => root.unmount()); root = createRoot(el);
    expect(await show(state([], { on: false, error: 'no answer' }))).toContain('The picks could not be read');
    expect([...el.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Open my full home page']);
  });

  const mounted = vi.fn(), Full = () => { React.useEffect(() => { mounted(); }, []); return React.createElement('p', null, 'TODAY HOME'); };
  const home = () => draw(React.createElement(HomeWithFrontPage, { full: React.createElement(Full), userName: 'Sam', onNav: nav, now }));
  it('today\u2019s home page is one tap away, and one tap back', async () => {
    data.loadSpeedPicks.mockResolvedValue(state(ALL)); data.loadRushDays.mockResolvedValue([]);
    expect(await home()).not.toContain('TODAY HOME'); expect(mounted).not.toHaveBeenCalled();
    await press('Open my full home page'); expect(el.textContent).toContain('TODAY HOME'); expect(el.querySelector('[data-front-page]')).toBeNull();
    await press('Back to the front page'); expect(el.textContent).not.toContain('TODAY HOME'); expect(db.saveUserSetting).not.toHaveBeenCalled();
  });
  it('can be switched off, stays off, and comes back', async () => {
    data.loadSpeedPicks.mockResolvedValue(state(ALL)); data.loadRushDays.mockResolvedValue([]);
    await home(); await press('Open my full home page'); await press('Keep this as my home page');
    expect(db.saveUserSetting).toHaveBeenLastCalledWith('front_page', { off: true });
    await act(async () => root.unmount()); root = createRoot(el); resetPeek(); db.loadUserSetting.mockResolvedValue({ off: true });
    expect(await home()).toContain('TODAY HOME'); expect(el.textContent).not.toContain('Keep this');
    await press('Use the new front page'); expect(db.saveUserSetting).toHaveBeenLastCalledWith('front_page', { off: false }); expect(el.textContent).not.toContain('TODAY HOME');
  });
  it('off on one device is off on the next', async () => {
    data.loadSpeedPicks.mockResolvedValue(state(ALL)); data.loadRushDays.mockResolvedValue([]); db.loadUserSetting.mockResolvedValue({ off: true });
    await home(); expect(el.textContent).toContain('TODAY HOME'); expect(el.textContent).toContain('Use the new front page');
  });
  it('if the page breaks, today\u2019s home page shows instead and the error is reported', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    data.loadSpeedPicks.mockResolvedValue(state([{ ...pick('0005183', 260), rush: 9 }])); data.loadRushDays.mockResolvedValue([]);
    expect(await home()).toContain('TODAY HOME'); expect(db.reportRuntimeError).toHaveBeenCalled(); quiet.mockRestore();
  });
});

describe('the top bar on this page', () => {
  const read = f => readFileSync(process.cwd() + f, 'utf8');
  it('hides the state and date buttons here, and nowhere else', () => {
    expect(read('/src/meridian.css')).toContain('.mf-app-root:has([data-front-page]) :is([data-tour="scope-filter"], [data-topbar-date]) { display: none !important; }');
    const bar = read('/src/app/shell.js');
    expect(bar).toContain("'data-tour':'scope-filter'"); expect(bar).toContain("div({'data-topbar-date':'',style:{display:'contents'}},h(DatePicker,");
  });
});

describe('who sees it', () => {
  const app = readFileSync(process.cwd() + '/src/app/App.js', 'utf8');
  it('the developer admin login, never while viewing as someone else', () => {
    expect(app).toContain("homeFor(isDeveloper&&userRole==='admin'&&!viewAsActive,{userName,onNav:goRoute},h(AtAGlance,{");
    expect(app).toContain('(own ? React.createElement(React.Suspense');
    expect(app.match(/front-page\.js/g)).toHaveLength(1); // its own chunk, nothing loaded for anyone else
  });
});
