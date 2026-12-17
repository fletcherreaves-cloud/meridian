// @vitest-environment happy-dom
// @ts-nocheck
// Reports hub DONE WHEN 2 (v6.201): every one of the 17 reports' primary screen carries the SAME export
// menu -- Print, CSV, Excel, PDF in one "Export" menu (src/components/ReportExportMenu.js, the code
// ReportShell itself now uses) plus Share (RoutePanelShell's own screenshot button). Renders the REAL
// panels and drives the REAL menu, so a revert of any panel's wiring fails here (a test that only
// imported the helper would still pass).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const spy = {
  csv: vi.fn(), xlsx: vi.fn(), pdf: vi.fn(), pdfHtml: vi.fn(), printFlat: vi.fn(), printHtml: vi.fn(), access: vi.fn(),
};
vi.mock('../utils/report-export.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    exportReportCSV: (...a) => spy.csv(...a),
    exportReportXLSX: (...a) => spy.xlsx(...a),
    exportReportPDF: (...a) => spy.pdf(...a),
    exportReportPDFFromHTML: (...a) => spy.pdfHtml(...a),
    printReportHTML: (...a) => spy.printFlat(...a),
  };
});
vi.mock('../utils/print-html.js', () => ({ printHtml: (...a) => spy.printHtml(...a) }));

let _forms = [];
let _shiftPay = [];
vi.mock('../lib/supabase.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    loadCustomLocationGroups: async () => [],
    loadQsrFormsCompletion: async () => _forms,
    loadLifeLenzShiftPay: async () => _shiftPay,
    loadLifeLenzShiftAssignments: async () => [],
    logAppAccess: async (...a) => { spy.access(...a); return { error: null }; },
  };
});

import { ReportExportMenu, specToExportData } from '../components/ReportExportMenu.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { FormsCompletionPanel } from '../views/forms-panel.js';
import { PayRateHistoryPanel } from '../views/pay-rate-history.js';
import { TopBottomTab } from '../views/top-bottom-performers.js';
import { StoreOnePager } from '../views/analytics.js';
import { readinessStoreTable } from '../views/visit-readiness-report.js';
import { scopePdfCss } from '../utils/report-export.js';
import { REPORTS_17 } from '../app/reports-catalog.js';

const FIVE = ['Print', 'CSV', 'Excel', 'PDF'];

let mounted = [];
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  mounted.push({ container, root });
  return container;
}
const btnByText = (re) => [...document.querySelectorAll('button')].find(b => re.test(b.textContent));
const menuOpen = () => [...document.body.querySelectorAll('button')].some(x => /CSV/.test(x.textContent));
async function openMenu() {
  const b = btnByText(/Export/);
  expect(b, 'an Export menu is on screen').toBeTruthy();
  if (!menuOpen()) await act(async () => { b.click(); });
  return [...document.body.querySelectorAll('button')].map(x => x.textContent);
}
async function pick(re) {
  await openMenu();
  const b = [...document.body.querySelectorAll('button')].find(x => re.test(x.textContent));
  expect(b, String(re)).toBeTruthy();
  await act(async () => { b.click(); });
}
const hasFive = (labels) => {
  for (const w of FIVE) expect(labels.some(l => l.includes(w)), `${w} in ${JSON.stringify(labels)}`).toBe(true);
};

beforeEach(() => { Object.values(spy).forEach(f => f.mockReset()); _forms = []; _shiftPay = []; });
afterEach(() => { for (const m of mounted) { act(() => m.root.unmount()); m.container.remove(); } mounted = []; document.body.innerHTML = ''; });

describe('the shared menu itself', () => {
  it('shows Print, CSV, Excel, PDF in one Export menu and Share beside it, and reads the data at click time', async () => {
    let rows = [['a', 1]];
    await mount(React.createElement(RoutePanelShell, {
      title: 'Demo', onBack: () => {},
      headerExtra: React.createElement(ReportExportMenu, { title: 'Demo', filename: 'Demo_file', getExportData: () => ({ title: 'Demo', headers: ['k', 'v'], rows }) }),
    }, 'body'));
    expect(btnByText(/Share/), 'Share button from RoutePanelShell').toBeTruthy();
    hasFive(await openMenu());
    rows = [['b', 2]]; // changed AFTER render: export must reflect what is on screen now
    await pick(/CSV/);
    expect(spy.csv).toHaveBeenCalledTimes(1);
    expect(spy.csv.mock.calls[0][0]).toMatchObject({ filename: 'Demo_file', headers: ['k', 'v'], rows: [['b', 2]] });
    await pick(/Excel/);
    expect(spy.xlsx.mock.calls[0][0]).toMatchObject({ filename: 'Demo_file', sheetName: 'Demo', rows: [['b', 2]] });
    await pick(/Print/);
    expect(spy.printFlat).toHaveBeenCalledTimes(1);
    await pick(/PDF/);
    expect(spy.pdf).toHaveBeenCalledTimes(1);
  });

  it('with a bespoke print layout, Print and PDF both use it (never the flat table)', async () => {
    await mount(React.createElement(ReportExportMenu, {
      title: 'Demo', filename: 'Demo', getExportData: () => ({ title: 'Demo', headers: ['k'], rows: [] }), getPrintHTML: () => '<html><body>OWNER LAYOUT</body></html>',
    }));
    await pick(/Print/);
    expect(spy.printHtml).toHaveBeenCalledWith('<html><body>OWNER LAYOUT</body></html>');
    expect(spy.printFlat).not.toHaveBeenCalled();
    await pick(/PDF/);
    expect(spy.pdfHtml.mock.calls[0][0].html).toContain('OWNER LAYOUT');
    expect(spy.pdf).not.toHaveBeenCalled();
  });

  it('renders nothing when disabled (no menu item that does nothing)', async () => {
    const c = await mount(React.createElement(ReportExportMenu, { title: 'D', filename: 'D', enabled: false, getExportData: () => ({}) }));
    expect(c.textContent).toBe('');
  });

  it('specToExportData turns the older {rows:[{}], columns} spec into the shared headers/rows contract', () => {
    const d = specToExportData({ title: 'T', rows: [{ a: 1, b: null }], columns: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] });
    expect(d).toMatchObject({ title: 'T', headers: ['A', 'B'], rows: [[1, '']] });
  });
});

describe('real panels carry the menu and export what they show', () => {
  it('Form completions: per-form completion table for the current window', async () => {
    const FORM = 'aaaaaaaa-0000-4000-8000-000000000001';
    const r = (iso, st) => ({ loc: '0006178', formId: FORM, formTitle: 'Breakfast Pre-Shift', occurrenceKey: iso, statusState: st, missed: st === 'missed', hasResponse: st === 'completed' });
    _forms = [r('2026-08-19T11:00:00Z', 'completed'), r('2026-08-19T12:00:00Z', 'completed'), r('2026-08-19T13:00:00Z', 'completed'), r('2026-08-19T14:00:00Z', 'missed')];
    await mount(React.createElement(FormsCompletionPanel, { onClose: () => {} }));
    hasFive(await openMenu());
    await pick(/CSV/);
    const arg = spy.csv.mock.calls[0][0];
    expect(arg.headers).toContain('Completion %');
    expect(arg.rows).toHaveLength(1);
    expect(arg.rows[0][0]).toBe('Breakfast Pre-Shift');
    expect(arg.rows[0][1]).toBe(3); // completed
    expect(arg.rows[0][2]).toBe(4); // resolved
    expect(arg.rows[0][3]).toBe(75);
  });

  it('Pay rate history: the change table, raw numbers, for the current filter', async () => {
    const ds = { employeePayRateChanges: [{ source: 'qsr_tenure', loc: '0010422', personKey: 'g1', employeeName: 'J Mgr', jobTitle: 'General Manager', priorRate: 18, newRate: 19, effectiveDate: '2026-09-01' }] };
    await mount(React.createElement(PayRateHistoryPanel, { ds, stores: [{ loc: '0010422' }], onClose: () => {} }));
    hasFive(await openMenu());
    await pick(/Excel/);
    const arg = spy.xlsx.mock.calls[0][0];
    expect(arg.headers.slice(0, 7)).toEqual(['Store', 'Employee', 'Role', 'Effective', 'From rate', 'To rate', 'Change']);
    expect(arg.rows).toHaveLength(1);
    expect(arg.rows[0][1]).toBe('J Mgr');
    expect(arg.rows[0].slice(4, 7)).toEqual([18, 19, 1]);
    // wage data leaving the app is logged, like the view
    expect(spy.access.mock.calls.map(c => c[1])).toContain('pay-rate-history:export');
  });

  it('Leaderboards (Top and Bottom mode): every ranked store, thin stores flagged, in the shared menu', async () => {
    const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
    const days = Array.from({ length: 28 }, (_, i) => addDays(addDays(new Date(), -1), -i).toISOString().slice(0, 10));
    const ds = { qsrActSummaryRows: [], glimpseRows: [] };
    for (const date of days) { ds.qsrActSummaryRows.push({ loc: '90001', date, sales: 1000 }, { loc: '90002', date, sales: 500 }); }
    ds.qsrActSummaryRows.push({ loc: '90003', date: days[0], sales: 999999 });
    await mount(React.createElement(TopBottomTab, { stores: [{ loc: '90001' }, { loc: '90002' }, { loc: '90003' }], ds, onSelectStore: () => {} }));
    hasFive(await openMenu());
    await pick(/CSV/);
    const rows = spy.csv.mock.calls[0][0].rows;
    expect(rows.map(r => [r[2], r[5]])).toEqual([['90001', 'Ranked'], ['90002', 'Ranked'], ['90003', 'Insufficient data — excluded']]);
    expect(rows[0][0]).toBe(1);
  });

  it('Scorecard (Store One-Pager): Print and PDF produce the owner one-pager layout; CSV carries its KPI table', async () => {
    await mount(React.createElement(StoreOnePager, { stores: [{ loc: '3708' }], ds: { loaded: true }, settings: {}, onClose: () => {} }));
    expect(btnByText(/Share/)).toBeTruthy();
    hasFive(await openMenu());
    await pick(/Print/);
    expect(spy.printHtml).toHaveBeenCalledTimes(1);
    expect(spy.printHtml.mock.calls[0][0]).toContain('Store Performance Brief');
    expect(spy.printFlat).not.toHaveBeenCalled();
    await pick(/PDF/);
    expect(spy.pdfHtml.mock.calls[0][0].html).toContain('Store Performance Brief');
    await pick(/CSV/);
    const arg = spy.csv.mock.calls[0][0];
    expect(arg.headers[0]).toBe('Section');
    expect(arg.rows.filter(r => r[0] === 'Key performance indicator').map(r => r[1])).toEqual(
      ['Daily Sales ($)', 'Guest Count', 'Avg Check', 'Labor %', 'TPPH', 'OEPE (seconds)', 'Park %', 'FOB %']);
  });
});

describe('Visit readiness store table (what its menu exports)', () => {
  it('one row per store with the four area contributions, flag and top risk drivers', () => {
    const res = { stores: [{
      loc: '3708', readiness: 82.34, band: 'watch', coverage: 0.9, fsFlag: 'low', fsSource: 'proxy',
      audit: [{ key: 'speed', contribution: 28.1 }, { key: 'accuracy', contribution: 24 }, { key: 'quality', excluded: true }],
      topDrivers: [{ label: 'OEPE (DT)', actual: 130, target: 120, unit: 's', score: 0.5 }, { label: 'Fine', actual: 1, target: 1, unit: 'pct', score: 0.99 }],
      lastVisit: { type: 'CFV', score: 91.5, dateISO: '2026-10-01' },
    }] };
    const t = readinessStoreTable(res, { scopeLabel: 'All stores' });
    expect(t.headers).toHaveLength(t.rows[0].length);
    expect(t.rows[0].slice(1, 5)).toEqual(['3708', 82.3, 'Watch', 90]);
    expect(t.rows[0].slice(7, 11)).toEqual([28.1, 24, '', '']);
    expect(t.rows[0][11]).toBe('OEPE (130s vs 120s)');
    expect(t.rows[0][12]).toBe('CFV 91.50% on 2026-10-01');
  });
});

describe('PDF capture does not restyle the live app', () => {
  it('scopes a print layout\'s global resets under the capture container and drops @import / @media', () => {
    const css = "@import url('x.css');*{margin:0;padding:0}body{background:#f8fafc}.page{max-width:900px}@media print{body{background:white}}h1,h2{color:red}";
    const out = scopePdfCss(css, '.cap');
    expect(out).not.toMatch(/@import|@media/);
    expect(out).toContain('.cap, .cap *{margin:0;padding:0}');
    expect(out).toContain('.cap{background:#f8fafc}');
    expect(out).toContain('.cap .page{max-width:900px}');
    expect(out).toContain('.cap h1,.cap h2{color:red}');
    expect(out).not.toMatch(/(^|\})\s*(\*|body)\s*\{/);
  });
});

describe('all 17 reports: the primary screen is on the shared menu', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  // Primary screen of each of the 17 (catalog screens[0]) -> the file that renders it, and what proves the menu there.
  const PRIMARY = {
    'one-pager': ['views/analytics.js', 'ReportExportMenu'],
    'forms-completion': ['views/forms-panel.js', 'ReportExportMenu'],
    'channel-mix': ['views/channel-mix.js', 'ReportShell'],
    'item-velocity': ['views/item-velocity.js', 'ReportShell'],
    'weather-impact': ['views/weather-impact.js', 'ReportShell'],
    'trend-report': ['views/trend-report.js', 'ReportExportMenu'],
    'forecast-reports': ['views/analytics.js', 'ReportExportMenu'],
    'dt-sos': ['views/dt-speedofservice.js', 'ReportExportMenu'],
    'loss-prevention': ['views/loss-prevention-report.js', 'ReportShell'],
    'eom-dashboard': ['views/eom-dashboard.js', 'ReportExportMenu'],
    'conversion-efficiency': ['views/conversion-efficiency.js', 'ReportShell'],
    'labor-opportunity-cost': ['views/labor-opportunity-cost.js', 'ReportShell'],
    'pay-rate-history': ['views/pay-rate-history.js', 'ReportExportMenu'],
    'smg-voice': ['views/smg-voice.js', 'ReportExportMenu'],
    'visit-readiness': ['views/visit-readiness.js', 'ReportExportMenu'],
    'ranking': ['views/store-dash.js', 'ReportExportMenu'],
    'custom-reports': ['views/custom-report-builder.js', 'ReportShell'],
  };
  it('the map covers exactly the 17 catalog primary screens', () => {
    expect(Object.keys(PRIMARY).sort()).toEqual(REPORTS_17.map(r => r.screens[0]).sort());
  });
  for (const [screen, [file, needle]] of Object.entries(PRIMARY)) {
    it(`${screen} uses the shared menu (${needle} in ${file})`, () => {
      const src = read(file);
      expect(src).toContain(needle);
      // and none of the retired private export controls is left on these screens
      if (needle === 'ReportExportMenu') expect(src).not.toMatch(/LazyExportDropdown|⬇ Export CSV|🖨 Print Report/);
    });
  }
  it('Forecast reports\' second tab, Leaderboards\' other two modes and the Scorecard layout are covered too', () => {
    expect(read('features/lifelenz.js')).toContain('ReportExportMenu');
    expect(read('views/record-day.js')).toContain('ReportExportMenu');
    expect(read('views/top-bottom-performers.js')).toContain('ReportExportMenu');
    expect(read('views/analytics.js')).toMatch(/getPrintHTML:buildOnePagerHTML/);
  });
  it('ReportShell itself builds its menu from the same shared hook (one menu, not two)', () => {
    expect(read('components/ReportShell.js')).toContain("from './ReportExportMenu.js'");
    expect(read('components/ReportShell.js')).not.toMatch(/label: '⬇ CSV'/);
  });
});
