// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900003 follow-ups. C: plan-lens labor % defaults to the MONTHLY crew-labor target and offers a toggle for
// the yearly labor % (and both side by side). D: when a month has no monthly FOB/TPPH value the yearly value of the same
// name is shown, flagged temporary by the resolver and marked on screen until the monthly value exists.
// Both are proven through the real consumer (SmartTargetsPanel), not just the engine.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { resolveTarget, TEMPORARY_FALLBACK_NOTE } from '../engine/target-resolver.js';
import { smartOfficial, plannedMonth } from '../engine/smart-target-inputs.js';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDailySales: vi.fn().mockResolvedValue([]), loadGlimpse: vi.fn().mockResolvedValue([]), loadQsrFob: vi.fn().mockResolvedValue([]),
    loadFobRows: vi.fn().mockResolvedValue([]), loadDarOepeRows: vi.fn().mockResolvedValue([]), loadQsrActSummary: vi.fn().mockResolvedValue([]),
    loadSmartTargetAdjustments: vi.fn().mockResolvedValue({}), saveSmartTargetAdjustment: vi.fn(), applyOfficialTargets: vi.fn(),
    loadMonthlyTargets: vi.fn().mockResolvedValue({}), loadProfileNames: vi.fn().mockResolvedValue({}),
  };
});
import { SmartTargetsPanel } from '../views/smart-targets.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const planned = plannedMonth('2026-12-17'); // January 2027
const YEARLY = { 2027: { '3708': { tLabor: 0.231, tTpph: 5.9, tFOBTarget: 0.0444 } } };

describe('resolver: the temporary flag', () => {
  const run = (monthly, metric = 'tpph') => resolveTarget('3708', '2027-01-10', metric, 'plan', { yearly: YEARLY, monthly });
  it('no monthly value: yearly fallback, flagged temporary with a note', () => {
    const r = run({});
    expect(r.value).toBe(5.9);
    expect(r.source).toBe('yearly-fallback');
    expect(r.temporary).toBe(true);
    expect(r.temporaryNote).toBe(TEMPORARY_FALLBACK_NOTE);
  });
  it('a monthly value exists: monthly wins and the flag is off', () => {
    const r = run({ '2027-1': { '3708': { tTpph: 5.4 } } });
    expect([r.value, r.source, r.temporary, r.temporaryNote]).toEqual([5.4, 'monthly', false, null]);
  });
  it('labor has no fallback at all, and yearly labor is its own lens', () => {
    expect(run({}, 'laborPct').value).toBeNull();
    expect(run({}, 'laborPct').temporary).toBe(false);
    const y = resolveTarget('3708', '2027-01-10', 'laborPct', 'yearly', { yearly: YEARLY, monthly: {} });
    expect([y.value, y.field, y.temporary]).toEqual([0.231, 'tLabor', false]);
  });
  it('smartOfficial passes the flag and the yearly labor alongside in both mode', () => {
    const ds = { allYearlyTargets: YEARLY, allMonthlyTargets: { '2027-1': { '3708': { tCrewLabor: 0.205 } } } };
    expect(smartOfficial(ds, 'laborpct', '3708', planned).value).toBe(0.205);
    expect(smartOfficial(ds, 'laborpct', '3708', planned, { laborBasis: 'yearly' }).value).toBe(0.231);
    const both = smartOfficial(ds, 'laborpct', '3708', planned, { laborBasis: 'both' });
    expect([both.value, both.alt.value]).toEqual([0.205, 0.231]);
    expect(smartOfficial(ds, 'tpph', '3708', planned).temporary).toBe(true);
  });
});

describe('SmartTargetsPanel: labor toggle and temporary marker (real render)', () => {
  let container, root, fobRows = [];
  const mkRows = (loc, fields) => { const out = []; for (let n = 2; n <= 100; n++) out.push({ loc, date: new Date(Date.now() - n * 864e5), ...fields }); return out; };
  const baseDs = (monthly) => ({
    allYearlyTargets: YEARLY,
    allMonthlyTargets: monthly,
  });
  // Fewer than 8 stores in memory, so the panel fetches: feed the (mocked) loaders the same history.
  const feed = async () => {
    const m = await import('../lib/supabase.js');
    m.loadGlimpse.mockResolvedValue(mkRows('3708', { laborPct: 0.18, allNetSales: 3000 }));
    m.loadQsrActSummary.mockResolvedValue(mkRows('3708', { tpph: 6.2, actHrs: 90 }));
    m.loadFobRows.mockResolvedValue(fobRows);
  };
  beforeEach(() => {
    fobRows = [];
    try { window.localStorage.clear(); } catch (e) {}
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 17, 12, 0, 0));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    return feed();
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const mount = async (ds) => {
    await feed();
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds, stores: [], settings: {}, onClose: () => {}, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
  };
  const pick = async (key) => {
    const sel = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === key));
    await act(async () => { sel.value = key; sel.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 0)); });
  };
  const rowOf = () => [...container.querySelectorAll('tbody tr')].find(tr => /#3708/.test(tr.textContent));
  const basis = k => container.querySelector(`[data-labor-basis-opt="${k}"]`);
  const click = async (el) => { await act(async () => { el.click(); await new Promise(r => setTimeout(r, 0)); }); };
  const ds = () => baseDs({ '2027-1': { '3708': { tCrewLabor: 0.205 } } });

  it('labor defaults to the monthly crew target and the toggle switches to the yearly labor %, then both', async () => {
    await mount(ds()); await pick('laborpct');
    expect(container.querySelector('[data-labor-basis]')).toBeTruthy();
    expect(rowOf().textContent).toContain('20.50%');
    expect(rowOf().textContent).not.toContain('23.10%');
    expect(container.querySelector('[data-smart-basis]').textContent).toMatch(/monthly Crew Labor %/);
    // the one plain line saying they are separate targets
    expect(container.querySelector('[data-labor-basis-note]').textContent).toMatch(/separate target/);

    await click(basis('yearly'));
    expect(rowOf().textContent).toContain('23.10%');
    expect(rowOf().textContent).not.toContain('20.50%');
    expect(container.querySelector('thead').textContent).toContain('Official (yearly labor %)');
    expect(container.querySelector('[data-smart-basis]').textContent).toMatch(/yearly Labor %/);
    // Smart and Current are the same figures: the actual used did not change
    expect(rowOf().textContent).toContain('18.00%');

    await click(basis('both'));
    expect(rowOf().textContent).toContain('20.50%');
    expect(rowOf().textContent).toContain('23.10%');
    expect(rowOf().querySelector('[data-labor-yearly]').textContent).toBe('23.10%');
    expect(container.querySelector('thead').textContent).toContain('Official (monthly crew)');

    await click(basis('monthly'));
    expect(rowOf().textContent).not.toContain('23.10%');
    expect(rowOf().querySelector('[data-labor-yearly]')).toBeNull();
  });

  it('in the yearly or both view, Apply says it writes the monthly crew target (owner: label, not disable)', async () => {
    await feed();
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: ds(), stores: [], settings: {}, onClose: () => {}, embedded: true, canEditTargets: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    await pick('laborpct');
    const buttons = () => [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(buttons()).toContain('✓ Apply as Official');
    expect(container.querySelector('[data-apply-monthly-crew]')).toBeNull();
    await click(basis('yearly'));
    expect(buttons()).toContain('✓ Apply to monthly crew target');
    expect(buttons()).not.toContain('✓ Apply as Official');
    const rowBtn = rowOf().querySelector('[data-apply-monthly-crew]');
    expect(rowBtn.textContent).toBe('→ Monthly crew');
    expect(rowBtn.getAttribute('title')).toMatch(/not the yearly Labor %/);
    await click(basis('both'));
    expect(buttons()).toContain('✓ Apply to monthly crew target');
    await click(basis('monthly'));
    expect(buttons()).toContain('✓ Apply as Official');
  });

  it('the toggle only appears on the labor metric', async () => {
    await mount(ds());
    expect(container.querySelector('[data-labor-basis]')).toBeNull();
    await pick('laborpct');
    expect(container.querySelector('[data-labor-basis]')).toBeTruthy();
  });

  it('the choice is remembered per viewer (localStorage) and survives a remount', async () => {
    await mount(ds()); await pick('laborpct'); await click(basis('yearly'));
    expect(window.localStorage.getItem('mf_smart_labor_basis')).toBe('yearly');
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await mount(ds()); await pick('laborpct');
    expect(rowOf().textContent).toContain('23.10%');
    expect(basis('yearly').getAttribute('aria-pressed')).toBe('true');
  });

  it('a throwing localStorage still renders with the monthly default', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await mount(ds()); await pick('laborpct');
    expect(rowOf().textContent).toContain('20.50%');
    await click(basis('yearly'));
    expect(rowOf().textContent).toContain('23.10%');
  });

  it('TPPH with no monthly value shows the yearly value marked temporary; with a monthly value the marker is gone', async () => {
    await mount(baseDs({})); await pick('tpph');
    expect(rowOf().textContent).toContain('5.9');
    const badge = rowOf().querySelector('[data-temporary-target]');
    expect(badge).toBeTruthy();
    expect(badge.getAttribute('title')).toMatch(/until that month's monthly targets are loaded/);
    expect(container.querySelector('[data-temporary-note]').textContent).toMatch(/not loaded yet/);

    act(() => { root.unmount(); }); root = createRoot(container);
    await mount(baseDs({ '2027-1': { '3708': { tTpph: 5.4 } } })); await pick('tpph');
    expect(rowOf().textContent).toContain('5.4');
    expect(rowOf().textContent).not.toContain('5.9');
    expect(rowOf().querySelector('[data-temporary-target]')).toBeNull();
    expect(container.querySelector('[data-temporary-note]')).toBeNull();
  });

  it('FOB with no monthly value is marked temporary too (resolver flag, not label text)', async () => {
    const snap = (date, sales, tot) => ({ loc: '3708', date, sales, fobPct: tot, compWaste: 0.002, rawWaste: 0.002, condiment: 0.019, empMeal: 0.004, statVar: 0.01, unexplained: 0 });
    fobRows = [snap('2026-09-30', 300000, 0.039), snap('2026-10-31', 310000, 0.04), snap('2026-11-30', 320000, 0.041)];
    await mount(baseDs({})); await pick('fob');
    expect(rowOf().textContent).toContain('4.44%');
    expect(rowOf().querySelector('[data-temporary-target]')).toBeTruthy();
    act(() => { root.unmount(); }); root = createRoot(container);
    await mount(baseDs({ '2027-1': { '3708': { tFOBTarget: 0.0399 } } })); await pick('fob');
    expect(rowOf().textContent).toContain('3.99%');
    expect(rowOf().querySelector('[data-temporary-target]')).toBeNull();
  });
});
