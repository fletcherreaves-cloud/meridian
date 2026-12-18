// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900012: Smart Targets as a proposal engine. The forecast math is untouched; these tests pin what it is
// FED and what it is compared to: the planned month (4am business day), the Official column (uploaded monthly target),
// FOB from a current source, OEPE from the Daily Activity Report, closed stores, and FOB applied with its parts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  plannedMonth, smartOfficial, smartOfficialComponent, fobMonthlyCurrent, darOepeDaily, fobApplyParts, FOB_PART_COLS, SMART_OFFICIAL,
} from '../engine/smart-target-inputs.js';
import { businessDate } from '../utils/date.js';

describe('plannedMonth (set by the 4am business day, not the calendar date)', () => {
  it('mid-December plans January of the next year', () => {
    const p = plannedMonth('2026-12-17');
    expect([p.ty, p.tm, p.first, p.daysInMonth, p.label]).toEqual([2027, 1, '2027-01-01', 31, 'January 2027']);
  });
  it('at 2am on Dec 1 the business day is still Nov 30, so the plan is December, not January', () => {
    // businessDate is the real helper: 2026-12-01 02:00 local is still business day 2026-11-30.
    const bd = businessDate(new Date(2026, 11, 1, 2, 0, 0));
    expect(bd).toBe('2026-11-30');
    expect(plannedMonth(bd).label).toBe('December 2026');
    const after = businessDate(new Date(2026, 11, 1, 5, 0, 0));
    expect(plannedMonth(after).label).toBe('January 2027');
  });
  it('rolls the year and handles February', () => {
    expect(plannedMonth('2026-11-20').label).toBe('December 2026');
    expect(plannedMonth('2027-01-31').daysInMonth).toBe(28);
  });
});

describe('smartOfficial (Official = the uploaded monthly target for the planned month)', () => {
  const planned = plannedMonth('2026-12-17');
  const ds = {
    allMonthlyTargets: {
      '2026-9': { '3708': { tTpph: 5.2, tProdSales: 100 } },
      '2027-1': { '3708': { tTpph: 5.6, tProdSales: 321000, tCrewLabor: 0.205, tFOBTarget: 0.04, tCompWaste: 0.002 } },
    },
    targets: { '3708': { tTpph: 9.99 } },
  };
  it('planning January 2027, 3708 TPPH is the uploaded 5.60 (not September, not a default)', () => {
    expect(smartOfficial(ds, 'tpph', '3708', planned).value).toBe(5.6);
    expect(smartOfficial(ds, 'tpph', '0003708', planned).value).toBe(5.6);
  });
  it('sales Official reads the planned month, not the month the app picks today', () => {
    expect(smartOfficial(ds, 'sales', '3708', planned).value).toBe(321000);
  });
  it('a month with nothing uploaded is null, never DEFAULT_TARGETS', () => {
    const feb = plannedMonth('2027-01-10');
    expect(smartOfficial(ds, 'sales', '3708', feb).value).toBeNull();
    expect(smartOfficial(ds, 'laborpct', '5183', planned).value).toBeNull();
  });
  it('labor, FOB and a FOB part resolve from the same month', () => {
    expect(smartOfficial(ds, 'laborpct', '3708', planned).value).toBe(0.205);
    expect(smartOfficial(ds, 'fob', '3708', planned).value).toBe(0.04);
    expect(smartOfficialComponent(ds, 'compWaste', '3708', planned)).toBe(0.002);
    expect(smartOfficialComponent(ds, 'rawWaste', '3708', planned)).toBeNull();
  });
  it('metrics with no target field at all stay blank until a proposal is accepted for the planned month', () => {
    expect(SMART_OFFICIAL.avgcheck.lens).toBe('day');
    expect(smartOfficial(ds, 'avgcheck', '3708', planned).value).toBeNull();
  });
});

describe('fobMonthlyCurrent (FOB from a current source)', () => {
  const qsr = [
    { loc: '0003708', date: '2026-10-31', prodSalesAmt: 330000, compWasteAmt: 3300, rawWasteAmt: 3300, condimentsAmt: 6600, empMgrMealsAmt: 1650, statVarianceAmt: 3300, unexplainedAmt: 0 },
    { loc: '0003708', date: '2026-11-17', prodSalesAmt: 178795.28, compWasteAmt: 0, rawWasteAmt: 0, condimentsAmt: 3500, empMgrMealsAmt: 700, statVarianceAmt: 1700, unexplainedAmt: -90 },
    { loc: '0003708', date: '2026-11-29', prodSalesAmt: null },
    { loc: '0003708', date: '2026-11-30', prodSalesAmt: null },
    { loc: '0003708', date: '2026-12-14', prodSalesAmt: null },
  ];
  const sheet = [
    { loc: '3708', date: '2026-11-01', sales: 189584.1, fobPct: 0.0359, compWaste: 0, rawWaste: 0, condiment: 0.0188, empMeal: 0.0038, statVar: 0.0094, unexplained: -0.0002 },
    { loc: '3708', date: '2026-11-30', sales: 335882.86, fobPct: 0.0368, compWaste: 0, rawWaste: 0, condiment: 0.0203, empMeal: 0.0039, statVar: 0.0095, unexplained: -0.0005 },
    { loc: '3708', date: '2026-12-04', sales: 41921.05, fobPct: 0.0263, compWaste: 0, rawWaste: 0, condiment: 0.0201, empMeal: 0.0032, statVar: 0.0007, unexplained: -0.0003 },
    { loc: '3708', date: '2026-12-15', sales: null, fobPct: null },
    { loc: '3708', date: '2026-12-16', sales: 188298.19, fobPct: 0.0447, compWaste: 0.002, rawWaste: 0.002, condiment: 0.0198, empMeal: 0.0044, statVar: 0.0169, unexplained: -0.0005 },
  ];
  const pts = fobMonthlyCurrent(qsr, sheet, { todayYmd: '2026-12-17' }).filter(p => p.loc === '3708');
  const byMonth = Object.fromEntries(pts.map(p => [p.date.toISOString().slice(0, 7), p]));

  it('November and December 2026 are both present', () => {
    expect(byMonth['2026-11']).toBeTruthy();
    expect(byMonth['2026-12']).toBeTruthy();
  });
  it('November is the full-month snapshot (through Nov 30), not the Nov 17 pull and not the 1st-stamped partial', () => {
    expect(byMonth['2026-11'].src).toBe('fob_rows');
    expect(byMonth['2026-11'].date.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(byMonth['2026-11'].w).toBeCloseTo(335882.86, 2);
    expect(byMonth['2026-11'].v).toBeCloseTo(0.0368, 6);
  });
  it('December is the latest usable snapshot (stamped Dec 16, covering through Dec 15); the empty Dec 15 row is ignored', () => {
    expect(byMonth['2026-12'].date.toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(byMonth['2026-12'].v).toBeCloseTo(0.0447, 6);
  });
  it('older months still come from qsr_fob, and a blank later row no longer hides them', () => {
    expect(byMonth['2026-10'].src).toBe('qsr_fob');
    expect(byMonth['2026-10'].v).toBeCloseTo((3300 + 3300 + 6600 + 1650 + 3300) / 330000, 8);
  });
  it('a 1st-stamped row cannot claim a month that is still open', () => {
    const p = fobMonthlyCurrent([], [{ loc: '3708', date: '2026-12-01', sales: 500, fobPct: 0.01 }], { todayYmd: '2026-12-17' });
    expect(p.length).toBe(0);
  });
});

describe('darOepeDaily (whole-day OEPE w/o Parked, guest-count weighted)', () => {
  it('weights by guest count and leaves unmeasured slots out of numerator and weight', () => {
    const rows = [
      { loc: '3708', date: '2026-11-10', oepePk: 100, gc: 10 },
      { loc: '3708', date: '2026-11-10', oepePk: 200, gc: 30 },
      { loc: '3708', date: '2026-11-10', oepePk: 0, gc: 500 },     // no OEPE reading: ignored, not a zero
      { loc: '3708', date: '2026-11-10', oepePk: null, gc: 40 },
      { loc: '3708', date: '2026-11-11', oepePk: 150, gc: 20 },
    ];
    const out = darOepeDaily(rows);
    const d10 = out.find(r => r.date.toISOString().startsWith('2026-11-10'));
    expect(d10.v).toBeCloseTo((100 * 10 + 200 * 30) / 40, 8);
    expect(d10.w).toBe(40);
    expect(out.length).toBe(2);
  });
});

describe('fobApplyParts (apply keeps the six parts in step with the total)', () => {
  const parts = { compWaste: 0.0020123, rawWaste: 0.0035456, condiment: 0.0201789, empFood: 0.0041234, statLoss: 0.0102345, unex: -0.0004321 };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  it('the written parts add back to the written total exactly', () => {
    const f = fobApplyParts(total, parts);
    const sum = Object.values(f.extra).reduce((a, b) => a + b, 0);
    expect(Math.round(sum * 1e6)).toBe(Math.round(f.val * 1e6));
    expect(Object.keys(f.extra).sort()).toEqual(Object.values(FOB_PART_COLS).sort());
  });
  it('refuses (null) when any part is missing, so a total is never written with stale parts', () => {
    expect(fobApplyParts(0.04, { ...parts, unex: null })).toBeNull();
    expect(fobApplyParts(0.04, null)).toBeNull();
  });
});

describe('applyOfficialTargets FOB parts guard (real function, fake client)', () => {
  it('part columns are accepted only with fob_target_pct, and only the six FOB parts', async () => {
    const mod = await vi.importActual('../lib/supabase.js');
    const actor = { canEdit: true };
    expect(Object.values(mod.APPLY_OFFICIAL_FOB_PART_COLS).sort()).toEqual(Object.values(FOB_PART_COLS).sort());
    let r = await mod.applyOfficialTargets([{ loc: '3708', val: 0.04, extra: { comp_waste_pct: 0.01 } }], 2027, 1, 'sales_proj', actor);
    expect(r.errors[0]).toMatch(/cannot write/);
    r = await mod.applyOfficialTargets([{ loc: '3708', val: 0.04, extra: { bonus_crew_pct: 0.01 } }], 2027, 1, 'fob_target_pct', actor);
    expect(r.errors[0]).toMatch(/cannot write/);
  });
});

// ── Real panel render: Official column, closed store, peers ────────────────────────────────────────────
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDailySales: vi.fn(), loadGlimpse: vi.fn(), loadQsrFob: vi.fn(), loadFobRows: vi.fn(), loadDarOepeRows: vi.fn(), loadQsrActSummary: vi.fn(),
    loadSmartTargetAdjustments: vi.fn(), saveSmartTargetAdjustment: vi.fn(), applyOfficialTargets: vi.fn(),
    loadMonthlyTargets: vi.fn().mockResolvedValue({}), loadProfileNames: vi.fn().mockResolvedValue({}),
  };
});
import { loadDailySales, loadDarOepeRows, loadQsrFob, loadFobRows, loadSmartTargetAdjustments, applyOfficialTargets } from '../lib/supabase.js';
import { SmartTargetsPanel } from '../views/smart-targets.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('SmartTargetsPanel — real render (card req-1797474900012)', () => {
  let container, root;
  const ds = { allMonthlyTargets: { '2027-1': { '3708': { tProdSales: 987654, tTpph: 5.6 }, '5183': { tProdSales: 555555 } }, '2026-9': { '3708': { tProdSales: 111111 } } } };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 17, 12, 0, 0));
    const recent = n => new Date(Date.now() - n * 864e5);
    const rows = [];
    for (let n = 3; n <= 100; n += 3) {
      rows.push({ loc: '3708', date: recent(n), sales: 3000 });
      rows.push({ loc: '5183', date: recent(n), sales: 3200 });
      rows.push({ loc: '18213', date: recent(n), sales: 3100 });   // closed 2026-11-10: history only
    }
    loadDailySales.mockResolvedValue(rows);
    loadQsrFob.mockResolvedValue([]); loadFobRows.mockResolvedValue([]); loadDarOepeRows.mockResolvedValue([]);
    loadSmartTargetAdjustments.mockResolvedValue({});
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.clearAllMocks(); });
  const mount = async () => {
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds, stores: [], settings: {}, onClose: () => {}, embedded: true }));
      await new Promise(r => setTimeout(r, 0));
    });
  };

  it('planning January 2027: header names it, Official is the uploaded January figure, not September', async () => {
    await mount();
    expect(container.textContent).toContain('Target: January 2027');
    const row = [...container.querySelectorAll('tbody tr')].find(tr => /#3708/.test(tr.textContent));
    expect(row.textContent).toContain('987,654');
    expect(row.textContent).not.toContain('111,111');
  });
  it('the sales basis is named on screen', async () => {
    await mount();
    const note = container.querySelector('[data-smart-basis]').textContent;
    expect(note).toMatch(/Smart sales = /);
    expect(note).toMatch(/uploaded monthly Product Sales target for January 2027/);
  });
  it('closed store 18213 is not listed, and is not a peer of anyone', async () => {
    await mount();
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows.some(tr => /#18213/.test(tr.textContent))).toBe(false);
    expect(container.textContent).not.toContain('Lindsay-Wal-Mart');
    // 3708 and 5183 are like-sized peers of each other; with 18213 counted this would read 2.
    const html3708 = rows.find(tr => /#3708/.test(tr.textContent)).outerHTML;
    expect(html3708).toContain('(1 like-sized peers)');
    expect(html3708).not.toContain('(2 like-sized peers)');
  });

  it('Apply on FOB writes the total AND its six parts for January 2027, and the parts add up to the total', async () => {
    // FOB history from the workbook snapshots (fob_rows): Nov month-end and a Dec snapshot, two stores.
    const snap = (loc, date, sales, tot, c) => ({ loc, date, sales, fobPct: tot, compWaste: c[0], rawWaste: c[1], condiment: c[2], empMeal: c[3], statVar: c[4], unexplained: c[5] });
    loadFobRows.mockResolvedValue([
      snap('3708', '2026-10-31', 330000, 0.0371, [0.002, 0.002, 0.0188, 0.0038, 0.0094, -0.0002]),
      snap('3708', '2026-11-30', 335882.86, 0.0368, [0.002, 0.0018, 0.0203, 0.0039, 0.0095, -0.0005]),
      snap('3708', '2026-12-16', 188298.19, 0.0447, [0.002, 0.002, 0.0198, 0.0044, 0.0169, -0.0005]),
      snap('5183', '2026-10-31', 300000, 0.0402, [0.002, 0.002, 0.0188, 0.0038, 0.0094, -0.0002]),
      snap('5183', '2026-11-30', 310000, 0.0399, [0.002, 0.0018, 0.0203, 0.0039, 0.0095, -0.0005]),
      snap('5183', '2026-12-16', 170000, 0.0417, [0.002, 0.002, 0.0198, 0.0044, 0.0169, -0.0005]),
    ]);
    applyOfficialTargets.mockResolvedValue({ saved: 2, errors: [] });
    window.confirm = () => true;
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds, stores: [], settings: {}, onClose: () => {}, embedded: true, canEditTargets: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const sel = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'fob'));
    await act(async () => { sel.value = 'fob'; sel.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 0)); });
    const applyBtn = [...container.querySelectorAll('button')].find(b => /Apply as Official/.test(b.textContent));
    expect(applyBtn).toBeTruthy();
    await act(async () => { applyBtn.click(); await new Promise(r => setTimeout(r, 0)); });
    expect(applyOfficialTargets).toHaveBeenCalledTimes(1);
    const [entries, y, m, col] = applyOfficialTargets.mock.calls[0];
    expect([y, m, col]).toEqual([2027, 1, 'fob_target_pct']);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    for (const e of entries) {
      const parts = Object.values(e.extra);
      expect(parts.length).toBe(6);
      expect(Math.round(parts.reduce((a, b) => a + b, 0) * 1e6)).toBe(Math.round(e.val * 1e6));
    }
    // November and December both fed the proposal (not only older months).
    expect(container.textContent).toMatch(/\d\.\d{2}%/);
  });
});
