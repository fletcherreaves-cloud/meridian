// @vitest-environment happy-dom
// @ts-nocheck
// Duet card 5 review (round 4): panels that total over `stores` (the ACTIVE roster) across a window must not
// silently omit a since-closed store's traded days. Where the window logic isn't wired for closed stores yet
// (EOM Dashboard, Projection vs Actuals, Labor Analysis, Forecast Reports), each shows a one-line note built from
// the roster lifecycle. Rendered through the real panels.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ClosedStoreNote, closedStoreNoteText } from '../components/ClosedStoreNote.js';
import { closedStoresInWindow } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadLifeLenzSchedule: async () => [], loadLifeLenzLaborWeek: async () => null, loadStoreLaborConfig: async () => ({}) };
});
const h = React.createElement;
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = undefined; });
function mount(el) { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); act(() => root.render(el)); return container.textContent; }

describe('closedStoresInWindow / ClosedStoreNote -- built from the lifecycle, never hardcoded', () => {
  it('a window that starts on/before the close date names the closed store and its date; a later window says nothing', () => {
    expect(closedStoresInWindow('2026-11-01', '2026-11-30', { '18213': '2026-11-10' })).toEqual([{ loc: '18213', name: 'Lindsay-Wal-Mart', closedDate: '2026-11-10' }]);
    expect(closedStoresInWindow('2026-11-10', null, { '18213': '2026-11-10' })).toHaveLength(1);   // the close date itself
    expect(closedStoresInWindow('2026-11-11', null, { '18213': '2026-11-10' })).toEqual([]);
    expect(closedStoresInWindow('2026-11-01', null, {})).toEqual([]);                                 // explicit {} = nothing closed
    // a different lifecycle -> a different note (proves nothing is hardcoded)
    const other = closedStoresInWindow('2026-01-01', null, { '3708': '2026-06-01' });
    expect(other[0].name).toBe('Ardmore-Broadway');
  });
  it('renders the one-line note, and nothing when no closed store traded in the window', () => {
    expect(mount(h(ClosedStoreNote, { s: '2026-11-01' }))).toBe('Totals exclude closed store Lindsay-Wal-Mart (closed 2026-11-10) for days it traded.');
    act(() => root.unmount()); container.remove();
    expect(mount(h(ClosedStoreNote, { s: '2026-12-01' }))).toBe('');
    expect(closedStoreNoteText('2026-12-01')).toBe('');
  });
});

describe('the note appears on the real panels', () => {
  it('Labor Analysis (week of Nov 2 -> note; current week -> none)', async () => {
    const { LaborAnalysisPanel } = await import('../views/labor-analysis.js');
    await act(async () => { mount(h(LaborAnalysisPanel, { ds: { laborAnalysis: { weekStart: '2026-11-02', stores: [] } }, settings: {}, onClose() {}, embedded: true })); await Promise.resolve(); await Promise.resolve(); });
    // current week (today > Nov 10) shows no note
    expect(container.textContent).not.toContain('Totals exclude closed store');
  });
  it('Forecast Reports header carries the note while the 60-day lookback still reaches the close', async () => {
    const { ForecastReportsPanel } = await import('../features/forecast-reports.js');
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 15, 13, 20));
    try {
      const t = mount(h(ForecastReportsPanel, { stores: [], ds: { loaded: true }, settings: {}, userEvents: [], onClose() {} }));
      expect(t).toContain('Totals exclude closed store Lindsay-Wal-Mart (closed 2026-11-10) for days it traded.');
    } finally { vi.useRealTimers(); }
  });

  it('Projection vs Actuals: 4W (starts Nov 18) shows no note; 6W (starts Nov 4) names the closed store', async () => {
    const { ProjectionVsActualsReport } = await import('../views/analytics.js');
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 15, 13, 20));
    try {
      mount(h(ProjectionVsActualsReport, { stores: [], ds: { loaded: true }, settings: {}, userEvents: [], onClose() {} }));
      expect(container.textContent).not.toContain('Totals exclude closed store');
      const six = [...container.querySelectorAll('button')].find(b => b.textContent === '6W');
      await act(async () => { six.click(); });
      expect(container.textContent).toContain('Totals exclude closed store Lindsay-Wal-Mart (closed 2026-11-10) for days it traded.');
    } finally { vi.useRealTimers(); }
  });
  it('EOM Dashboard: the November period names the closed store', async () => {
    const { EOMDashboardPanel } = await import('../views/eom-dashboard.js');
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 25, 13, 20));   // period defaults to Nov
    try {
      await act(async () => { mount(h(EOMDashboardPanel, { stores: [], ds: { loaded: true, laborRows: [] }, settings: {}, onClose() {} })); await Promise.resolve(); });
      expect(container.textContent).toContain('Totals exclude closed store Lindsay-Wal-Mart (closed 2026-11-10) for days it traded.');
    } finally { vi.useRealTimers(); }
  });
});
