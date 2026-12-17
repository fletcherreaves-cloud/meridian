// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900003, follow-up A: Smart Targets proposals for the seven Daily-tab metrics the 2027 yearly file has no column
// for. All numbers here are made up. The point of the through-the-resolver tests is that an ACCEPTED proposal reaches the Daily
// tab (computeTargetsVsActual) from Jan 1 2027 and nothing else changes: revert the resolver ids, the OVERRIDABLE field list or the
// Daily-tab wiring and they fail, while the proposal engine alone would still pass.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const batchSpy = vi.fn(async (rows) => ({ error: null, saved: rows.length }));
const rulesSpy = vi.fn(async () => ({ error: null }));
let storedRules = null;
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), saveTargetOverridesBatch: (...a) => batchSpy(...a), saveGapTargetRules: (...a) => rulesSpy(...a), loadOrgConfig: async () => storedRules }));

const {
  GAP_METRICS, GAP_TARGETS_YEAR, computeGapProposals, proposeForStore, buildGapOverrideRows, acceptedValue, windowLevel, gapMetric, median,
} = await import('../engine/gap-targets.js');
const { indexTargetOverrides } = await import('../engine/target-overrides.js');
const { resolveTarget, DAILY_YEARLY_TARGETS_FROM } = await import('../engine/target-resolver.js');
const { computeTargetsVsActual, DAILY_TARGET_METRICS } = await import('../engine/targets-vs-actual.js');
const { DEFAULT_TARGETS } = await import('../constants.js');
const { lastClosedBusinessDay, addD } = await import('../utils/date.js');
const { saveTargetOverridesBatch: realBatch } = await vi.importActual('../lib/supabase.js');
const { GapTargetsSection } = await import('../views/smart-targets-gap.js');
const { normalizeGapRules, validateGapRules, DEFAULT_GAP_RULES } = await import('../engine/gap-targets.js');
const { CASH_OS_CRIT_THRESHOLD } = await import('../engine/cash-integrity.js');
const { saveGapTargetRules: realSaveRules } = await vi.importActual('../lib/supabase.js');

const END = lastClosedBusinessDay();
const mk = i => new Date(addD(END, -i).toISOString().slice(0, 10) + 'T00:00:00');
const OK12 = ['3708', '5183', '5985', '6972', '10422', '10915', '11657', '13113', '20475', '24471', '29760', '31357'];

// One store's 91 closed days. f(i) -> per-day overrides (i = days back from the last closed day).
function storeRows(loc, salesBase, f = () => ({})) {
  const act = [], ops = [], ctrl = [];
  for (let i = 0; i < 91; i++) {
    const date = mk(i), o = { promoPct: 0.03, tRedAPct: 0.004, tRedBPct: 0.04, drawerOpens: 60, cashOSAmt: -salesBase * 0.0004, posOverAmt: salesBase * 0.003, gc: salesBase / 10.5, ...f(i) };
    act.push({ loc, date, sales: salesBase, allNetSales: salesBase, gc: o.gc });
    ops.push({ loc, date, netSalesAmt: salesBase, promoPct: o.promoPct, tRedAPct: o.tRedAPct, tRedBPct: o.tRedBPct, drawerOpens: o.drawerOpens, posOverAmt: o.posOverAmt });
    ctrl.push({ loc, date, cashOSAmt: o.cashOSAmt, cashOSPct: o.cashOSAmt / salesBase });
  }
  return { act, ops, ctrl };
}
function buildDs(specs) {
  const ds = { qsrActSummaryRows: [], opsCashRows: [], ctrlRows: [], glimpseRows: [], cashRows: [], laborRows: [], opsRows: [], loaded: true, targets: {} };
  for (const [loc, base, f] of specs) { const r = storeRows(loc, base, f); ds.qsrActSummaryRows.push(...r.act); ds.opsCashRows.push(...r.ops); ds.ctrlRows.push(...r.ctrl); }
  return ds;
}
// 12 same-state stores, sales rising so the thirds are low (first 4), mid (next 4), high (last 4).
const baseSpecs = (over = {}) => OK12.map((loc, i) => [loc, 8000 + i * 600, over[loc]]);

describe('proposal = median of the three trailing windows (T3M / T6W / T3W), rates dollar-weighted', () => {
  // Drawer opens: last 21 days 30/day, days 21-41 20/day, older 10/day.
  const ds = buildDs([['3708', 9000, i => ({ drawerOpens: i < 21 ? 30 : i < 42 ? 20 : 10 })]]);
  const m = gapMetric('drawerOpens');
  it('windows are 21 / 42 / 91 days ending the last closed day, and the proposal is their median', () => {
    const p = proposeForStore(ds, '3708', m, END);
    expect(p.windows.t3w).toBeCloseTo(30, 9);
    expect(p.windows.t6w).toBeCloseTo(25, 9);
    expect(p.windows.t3m).toBeCloseTo((30 * 21 + 20 * 21 + 10 * 49) / 91, 9);
    expect(p.value).toBe(25);                                   // median of 30, 25, 16.92
  });
  it('a window level reads through metric-source (one spiky day moves a 21-day level, but only by its share)', () => {
    const d2 = buildDs([['3708', 9000, i => (i === 0 ? { promoPct: 0.10 } : {})]]);
    const v = windowLevel(d2, '3708', gapMetric('promoPct'), { s: mk(20), e: mk(0) }).value;
    expect(v).toBeGreaterThan(0.03); expect(v).toBeLessThan(0.10);
  });
  it('fewer than 14 resolved days, or fewer than two windows, gives no proposal (never a guess)', () => {
    const tiny = buildDs([['3708', 9000]]);
    tiny.opsCashRows = tiny.opsCashRows.filter(r => +r.date >= +mk(9));
    expect(proposeForStore(tiny, '3708', gapMetric('tRedAPct'), END).value).toBeNull();
  });
});

describe('Cash O/S: the one cash evaluator, magnitude target, floor and critical cap', () => {
  const cashOf = (amtFrac) => proposeForStore(buildDs([['3708', 10000, () => ({ cashOSAmt: -10000 * amtFrac })]]), '3708', gapMetric('cashOSPct'), END);
  it('a store running about 0.2% short gets a negative 0.20% target (Daily tab grades the size of the miss)', () => {
    const p = cashOf(0.002);
    expect(p.value).toBeCloseTo(-0.002, 6);
  });
  it('a store at about zero is not handed a target tighter than 0.10%', () => {
    expect(cashOf(0.00005).value).toBeCloseTo(-0.001, 6);
  });
  it('a store past the 0.50% critical line is held at the line and flagged, not given its own level as the goal', () => {
    const p = cashOf(0.02);
    expect(p.value).toBeCloseTo(-0.005, 6);
    expect(p.capped).toBe(true);
  });
  it('overs are graded the same as shorts (magnitude)', () => {
    expect(cashOf(-0.002).value).toBeCloseTo(-0.002, 6);
  });
});

describe('peer profile and flags', () => {
  // The outlier (mid band, 5985... index 6 = '11657') runs promo 3x its mid-band peers.
  const outlier = '11657';
  const ds = buildDs(baseSpecs({ [outlier]: () => ({ promoPct: 0.09 }) }));
  const model = computeGapProposals(ds, OK12, { end: END });
  it('profile is state + sales-volume third, from data we hold', () => {
    expect(model.profiles['3708']).toMatchObject({ state: 'OK', band: 'low' });
    expect(model.profiles['11657']).toMatchObject({ state: 'OK', band: 'mid' });
    expect(model.profiles['31357']).toMatchObject({ state: 'OK', band: 'high' });
  });
  it('each store has proposals for all seven metrics', () => {
    for (const m of GAP_METRICS) expect(model.counts.proposals[m.key]).toBe(12);
    expect(model.counts.storesWithProposal).toBe(12);
  });
  it('the outlier is flagged worse against its three peers; nobody else is', () => {
    const rows = model.byMetric.promoPct;
    const o = rows.find(r => r.loc === outlier);
    expect(o.peerN).toBe(3);
    expect(o.peerMedian).toBeCloseTo(0.03, 6);
    expect(o.flag).toBe('worse');
    expect(o.line).toMatch(/above similar stores/);
    expect(rows.filter(r => r.flag).map(r => r.loc)).toEqual([outlier]);
    expect(model.counts.flagged.promoPct).toBe(1);
    expect(model.counts.flaggedStores).toBe(1);
  });
  it('an unflagged store says it is safe to accept, in restaurant words', () => {
    const r = model.byMetric.promoPct.find(x => x.loc === '3708');
    expect(r.flag).toBeNull();
    expect(r.line).toMatch(/Safe to accept/);
  });
  it('a state with too few stores is widened to the volume third across states and says so', () => {
    const mixed = buildDs([...OK12.slice(0, 9).map((loc, i) => [loc, 8000 + i * 600]), ['6178', 8000 + 9 * 600], ['6838', 8000 + 10 * 600], ['10034', 8000 + 11 * 600]]);
    const m2 = computeGapProposals(mixed, [...OK12.slice(0, 9), '6178', '6838', '10034'], { end: END });
    const fl = m2.byMetric.promoPct.find(r => r.loc === '10034');
    expect(fl.widened).toBe(true);
    expect(fl.peerBasis).toMatch(/all states/);
  });
  it('a store with no sales (closed / not open) is not profiled and is nobody\'s peer', () => {
    const s = baseSpecs(); const d = buildDs(s);
    const m3 = computeGapProposals(d, [...OK12, '44689'], { end: END });
    expect(m3.profiles['44689']).toBeUndefined();
    expect(m3.counts.stores).toBe(12);
  });
});

describe('direction and units match how the Daily tab grades each metric (D7)', () => {
  it('every gap metric lines up with its DAILY_TARGET_METRICS row: same target field, direction, unit and abs-grading', () => {
    const unitMap = { usd: 'dollar', pct: 'pct', count: 'count' };
    for (const g of GAP_METRICS) {
      const d = DAILY_TARGET_METRICS.find(x => x.key === g.key);
      expect(d, g.key).toBeTruthy();
      expect(d.targetField, g.key).toBe(g.field);
      expect(d.better, g.key).toBe(g.better);
      expect(d.unit, g.key).toBe(unitMap[g.unit]);
      expect(!!d.gradeAbs, g.key).toBe(!!g.gradeAbs);
    }
  });
});

describe('accepted proposals reach the Daily tab through the resolver, from Jan 1 2027', () => {
  const ds0 = buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.09 }) }));
  const model = computeGapProposals(ds0, OK12, { end: END });
  const all = GAP_METRICS.flatMap(m => model.byMetric[m.key]);
  const accepted = all.filter(r => r.loc === '3708');                      // one store, all seven metrics
  const rows = buildGapOverrideRows(accepted);
  const withOv = { ...ds0, targetOverrides: indexTargetOverrides(rows) };
  const jan = { s: new Date(2027, 0, 1), e: new Date(2027, 0, 7) };
  const dec = { s: new Date(2026, 11, 20), e: new Date(2026, 11, 26) };
  const daily = (ds, loc, range) => Object.fromEntries(computeTargetsVsActual(ds, [loc], { which: 'daily', range, allYearlyTargets: {} })[0].metrics.map(m => [m.key, m]));

  it('writes twelve store-scope rows per metric, for the year, with the gate-matching field names', () => {
    expect(rows.length).toBe(12 * 7);
    expect(new Set(rows.map(r => r.scope_type))).toEqual(new Set(['store']));
    expect(new Set(rows.map(r => r.year))).toEqual(new Set([GAP_TARGETS_YEAR]));
    expect(new Set(rows.map(r => r.field))).toEqual(new Set(GAP_METRICS.map(m => m.field)));
  });
  it('resolveTarget serves the accepted value for the month viewed, from the override, for every metric', () => {
    for (const a of accepted) {
      const g = gapMetric(a.metric);
      const r = resolveTarget('3708', '2027-01-15', g.key, 'day', { yearly: {}, overrides: withOv.targetOverrides });
      expect(r.value, g.key).toBe(a.value);
      expect(r.source, g.key).toBe('override:store');
    }
  });
  it('Daily tab, Jan 2027: accepted values replace the built-in ones', () => {
    const d = daily(withOv, '3708', jan);
    for (const a of accepted) {
      expect(d[a.metric].target, a.metric).toBe(a.value);
      expect(d[a.metric].targetSource, a.metric).toBe('override');
      expect(d[a.metric].target, a.metric).not.toBe(DEFAULT_TARGETS['3708'][gapMetric(a.metric).field]);
    }
  });
  it('Daily tab, Dec 2026 (before the switch date): still the built-in values, byte for byte', () => {
    expect(DAILY_YEARLY_TARGETS_FROM).toBe('2027-01-01');
    const d = daily(withOv, '3708', dec);
    for (const g of GAP_METRICS) expect(d[g.key].target, g.key).toBe(DEFAULT_TARGETS['3708'][g.field] ?? null);
  });
  it('a store with nothing accepted keeps its built-in target in Jan 2027', () => {
    const d = daily(withOv, '5183', jan);
    for (const g of GAP_METRICS) expect(d[g.key].target, g.key).toBe(DEFAULT_TARGETS['5183'][g.field] ?? null);
  });
  it('an override for January does not leak into February (period-scoped)', () => {
    const janOnly = { ...ds0, targetOverrides: indexTargetOverrides(rows.filter(r => r.month === 1)) };
    const feb = daily(janOnly, '3708', { s: new Date(2027, 1, 1), e: new Date(2027, 1, 7) });
    expect(feb.promoPct.target).toBe(DEFAULT_TARGETS['3708'].tPromoPct);
    expect(daily(janOnly, '3708', jan).promoPct.target).toBe(accepted.find(a => a.metric === 'promoPct').value);
  });
  it('accept-all skips flagged stores; accepting a flagged one is explicit', () => {
    const promo = model.byMetric.promoPct;
    const unflagged = buildGapOverrideRows(promo, { onlyUnflagged: true });
    expect(new Set(unflagged.map(r => r.scope_id)).has('11657')).toBe(false);
    expect(new Set(unflagged.map(r => r.scope_id)).size).toBe(11);
    expect(buildGapOverrideRows(promo.filter(r => r.loc === '11657')).length).toBe(12);
  });
  it('acceptedValue reads back what was written', () => {
    expect(acceptedValue(withOv.targetOverrides, '3708', 'drawerOpens')).toBe(accepted.find(a => a.metric === 'drawerOpens').value);
    expect(acceptedValue(withOv.targetOverrides, '3708', 'notAMetric')).toBeNull();
    expect(acceptedValue(withOv.targetOverrides, '3708', 'promoPct')).toBe(accepted.find(a => a.metric === 'promoPct').value);
    expect(acceptedValue(withOv.targetOverrides, '5183', 'promoPct')).toBeNull();
  });
});

describe('the official-targets gate', () => {
  it('saveTargetOverridesBatch refuses without the gate, before touching the database', async () => {
    const r = await realBatch(buildGapOverrideRows([{ loc: '3708', metric: 'promoPct', value: 0.03 }]), { canEdit: false });
    expect(r.error).toMatch(/in charge of targets/);
    expect(r.saved).toBe(0);
  });
  it('refuses a bonus field or a row with no period', async () => {
    const r1 = await realBatch([{ scope_type: 'store', scope_id: '3708', field: 'tBonusLabor', value: 1, year: 2027, month: 1 }], { canEdit: true });
    expect(r1.error).toBeTruthy();
    const r2 = await realBatch([{ scope_type: 'store', scope_id: '3708', field: 'tPromoPct', value: 0.03 }], { canEdit: true });
    expect(r2.error).toBeTruthy();
  });
});

describe('Smart Targets review screen', () => {
  const ds = buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.09 }) }));
  const mount = async (props) => {
    const el = document.createElement('div'); document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(React.createElement(GapTargetsSection, { ds, userId: 'u1', userName: 'T', ...props })); });
    return { el, root };
  };
  it('without the gate it is review-only: no Accept buttons, and it says why', async () => {
    const { el } = await mount({ canEditTargets: false });
    expect(el.querySelector('[data-gap-accept-all]')).toBeNull();
    expect(el.textContent).toMatch(/Review only/);
    expect(el.textContent).toMatch(/Nothing is official until accepted/);
  });
  it('shows counts and the peer definition on screen', async () => {
    const { el } = await mount({ canEditTargets: false });
    expect(el.querySelector('[data-gap-summary]').textContent).toMatch(/of 12 open stores have a proposal/);
    expect(el.textContent).toMatch(/same state and the same sales-volume third/);
  });
  it('with the gate, Accept all unflagged writes 12 months per unflagged store through the batch saver', async () => {
    batchSpy.mockClear();
    const { el } = await mount({ canEditTargets: true });
    el.querySelector('[data-gap-metric="promoPct"]').click();
    await act(async () => { await Promise.resolve(); });
    const orig = window.confirm; window.confirm = () => true;
    await act(async () => { el.querySelector('[data-gap-accept-all]').click(); await Promise.resolve(); });
    window.confirm = orig;
    expect(batchSpy).toHaveBeenCalledTimes(1);
    const [rows, actor] = batchSpy.mock.calls[0];
    expect(actor.canEdit).toBe(true);
    expect(rows.length).toBe(11 * 12);
    expect(rows.every(r => r.field === 'tPromoPct' && r.scope_type === 'store' && r.year === 2027)).toBe(true);
    expect(rows.some(r => r.scope_id === '11657')).toBe(false);          // the flagged store was not swept in
  });
});

it('median helper', () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); expect(median([])).toBeNull(); });


describe('adjustable rules (floor, cap, peer-flag %)', () => {
  it('defaults: floor 0.10%, cap = the cash-integrity critical line (not a second copy), peer flag 30%', () => {
    expect(DEFAULT_GAP_RULES).toEqual({ cashFloor: 0.001, cashCap: CASH_OS_CRIT_THRESHOLD, flagPct: 0.30 });
    expect(normalizeGapRules(null)).toEqual(DEFAULT_GAP_RULES);
  });
  it('bad or missing values fall back per field; a floor at or above the cap falls both back', () => {
    expect(normalizeGapRules({ cashFloor: 'abc', cashCap: 0.01, flagPct: 0.5 })).toEqual({ cashFloor: 0.001, cashCap: 0.01, flagPct: 0.5 });
    expect(normalizeGapRules({ cashFloor: 0.01, cashCap: 0.004, flagPct: 0.5 })).toMatchObject({ cashFloor: 0.001, cashCap: CASH_OS_CRIT_THRESHOLD, flagPct: 0.5 });
    expect(normalizeGapRules({ flagPct: 9 }).flagPct).toBe(0.30);
    expect(validateGapRules({ cashFloor: 0.006, cashCap: 0.005, flagPct: 0.3 }).ok).toBe(false);
    expect(validateGapRules({ cashFloor: 0.001, cashCap: 0.005, flagPct: 0.3 }).ok).toBe(true);
  });
  it('the cap and floor change the proposal; the peer-flag percent changes who is flagged', () => {
    const d = buildDs([['3708', 10000, () => ({ cashOSAmt: -10000 * 0.02 })]]);
    const m = gapMetric('cashOSPct');
    expect(proposeForStore(d, '3708', m, END, { cashFloor: 0.001, cashCap: 0.03, flagPct: 0.3 })).toMatchObject({ capped: false });
    expect(proposeForStore(d, '3708', m, END, { cashFloor: 0.001, cashCap: 0.03, flagPct: 0.3 }).value).toBeCloseTo(-0.02, 6);
    const d2 = buildDs([['3708', 10000, () => ({ cashOSAmt: -1 })]]);
    expect(proposeForStore(d2, '3708', m, END, { cashFloor: 0.003, cashCap: 0.005, flagPct: 0.3 }).value).toBeCloseTo(-0.003, 6);
    const ds2 = buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.05 }) }));   // 67% above its peers' 3%
    expect(computeGapProposals(ds2, OK12, { end: END, rules: { flagPct: 0.3 } }).counts.flagged.promoPct).toBe(1);
    expect(computeGapProposals(ds2, OK12, { end: END, rules: { flagPct: 0.9 } }).counts.flagged.promoPct).toBe(0);
  });
  it('every flagged row carries a plain reason: its number, the peer median, how many peers, the percent and the line', () => {
    const ds2 = buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.09 }) }));
    const r = computeGapProposals(ds2, OK12, { end: END }).byMetric.promoPct.find(x => x.loc === '11657');
    expect(r.reason).toMatch(/Flagged because its proposal 9\.00% is 200% above the median 3\.00% of 3 similar stores/);
    expect(r.reason).toMatch(/more than 30% from the median and outside the peers' range/);
    expect(r.peerLocs.length).toBe(3);
  });
  it('a cash flag says the store\'s own level and the line', () => {
    const ds2 = buildDs(baseSpecs({ '3708': () => ({ cashOSAmt: -8000 * 0.02 }) }));
    const r = computeGapProposals(ds2, OK12, { end: END }).byMetric.cashOSPct.find(x => x.loc === '3708');
    expect(r.flag).toBe('worse');
    expect(r.reason).toMatch(/own cash level is 2\.00% of sales, past the 0\.50% line/);
  });
  it('too few peers: says so and does not flag', () => {
    const ds2 = buildDs(OK12.slice(0, 3).map((l, i) => [l, 9000 + i * 500, i === 2 ? () => ({ promoPct: 0.2 }) : undefined]));
    const r = computeGapProposals(ds2, OK12.slice(0, 3), { end: END }).byMetric.promoPct.find(x => x.loc === OK12[2]);
    expect(r.flag).toBeNull();
    expect(r.reason).toMatch(/Not compared: only \d similar store/);
  });
  it('saveGapTargetRules refuses without the gate', async () => {
    expect((await realSaveRules({ cashFloor: 0.001, cashCap: 0.005, flagPct: 0.3 }, { canEdit: false })).error).toMatch(/Only the person in charge/);
  });
});

describe('rules block and reasons on the real screen', () => {
  const ds = buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.09 }) }));
  const mount = async (props) => {
    const el = document.createElement('div'); document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(React.createElement(GapTargetsSection, { ds, userId: 'u1', userName: 'T', ...props })); });
    await act(async () => { await Promise.resolve(); });
    return { el, root };
  };
  const clickMetric = async (el, k) => { await act(async () => { el.querySelector('[data-gap-metric="' + k + '"]').click(); }); };
  it('read-only for everyone without the rules gate, with the defaults shown', async () => {
    const { el } = await mount({ canEditTargets: false, canEditGapRules: false });
    const v = el.querySelector('[data-gap-rules-values]').textContent;
    expect(v).toMatch(/floor 0\.10%/); expect(v).toMatch(/cap 0\.50%/); expect(v).toMatch(/Peer flag 30%/);
    expect(el.querySelector('[data-gap-rules-edit]')).toBeNull();
    expect(v).toMatch(/Read only/);
  });
  it('the reason shows with no click; the peer list is the tap', async () => {
    const { el } = await mount({ canEditTargets: false, canEditGapRules: false });
    await clickMetric(el, 'promoPct');
    const reason = el.querySelector('[data-gap-reason="11657"]').textContent;
    expect(reason).toMatch(/Flagged because its proposal 9\.00% is 200% above the median 3\.00% of 3 similar stores/);
    expect(el.querySelector('[data-gap-peers="11657"]')).toBeNull();
    await act(async () => { el.querySelector('[data-gap-peers-toggle="11657"]').click(); });
    expect(el.querySelector('[data-gap-peers="11657"]').textContent.length).toBeGreaterThan(5);
  });
  it('an editor changes the peer-flag %: proposals recompute, it is saved, and no accepted override is rewritten', async () => {
    rulesSpy.mockClear(); batchSpy.mockClear();
    const { el } = await mount({ ds: buildDs(baseSpecs({ '11657': () => ({ promoPct: 0.05 }) })), canEditTargets: true, canEditGapRules: true });
    await clickMetric(el, 'promoPct');
    expect(el.querySelector('[data-gap-summary]').textContent).toMatch(/1 sit far/);
    await act(async () => { el.querySelector('[data-gap-rules-edit]').click(); });
    const inp = el.querySelector('[data-gap-rule-input="flagPct"]');
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, '90'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { el.querySelector('[data-gap-rules-save]').click(); await new Promise(r => setTimeout(r, 20)); });
    expect(rulesSpy).toHaveBeenCalledTimes(1);
    expect(rulesSpy.mock.calls[0][0]).toMatchObject({ flagPct: 0.9 });
    expect(rulesSpy.mock.calls[0][1].canEdit).toBe(true);
    expect(el.querySelector('[data-gap-summary]').textContent).toMatch(/0 sit far/);
    expect(batchSpy).not.toHaveBeenCalled();
  });
  it('a floor at or above the cap is refused with a message and nothing is saved', async () => {
    rulesSpy.mockClear();
    const { el } = await mount({ canEditTargets: false, canEditGapRules: true });
    await act(async () => { el.querySelector('[data-gap-rules-edit]').click(); });
    const inp = el.querySelector('[data-gap-rule-input="cashFloor"]');
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, '0.9'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { el.querySelector('[data-gap-rules-save]').click(); await Promise.resolve(); });
    expect(el.querySelector('[data-gap-rules-msg]').textContent).toMatch(/cash floor must be below the cash cap/);
    expect(rulesSpy).not.toHaveBeenCalled();
  });
  it('stored rules from org_config are applied on load', async () => {
    storedRules = { cashFloor: 0.002, cashCap: 0.01, flagPct: 0.5 };
    const { el } = await mount({ canEditTargets: false, canEditGapRules: false });
    storedRules = null;
    expect(el.querySelector('[data-gap-rules-values]').textContent).toMatch(/floor 0\.20%.*cap 1\.00%.*Peer flag 50%/);
  });
});
