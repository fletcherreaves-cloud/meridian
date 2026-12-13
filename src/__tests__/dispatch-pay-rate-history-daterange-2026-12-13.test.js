// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Pay Rate History owner note: "add a
// date-range selector. Also flagged slow to load." The crew lookback window was a hardcoded
// 12 weeks with no UI control at all. Added a real DateRangeControl ("Crew Window") driving the
// existing `range` state. Also: loadLifeLenzShiftPay now gets `locs` scoped to the panel's own
// `stores` prop (perf measured directly against production: lifelenz_shift_pay has 70,262 rows
// tenant-wide and was pulled in full, unconditionally, on every open — see that function's own
// comment in lib/supabase.js for the full measurement and why a date-bounded fix was rejected).
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { PayRateHistoryPanel } from '../views/pay-rate-history.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const loadLifeLenzShiftPayMock = vi.fn(async () => []);
const loadLifeLenzShiftAssignmentsMock = vi.fn(async () => []);

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadLifeLenzShiftPay: (...a) => loadLifeLenzShiftPayMock(...a),
    loadLifeLenzShiftAssignments: (...a) => loadLifeLenzShiftAssignmentsMock(...a),
    logAppAccess: async () => ({ error: null }),
  };
});

const STORES = [{ loc: '3708' }, { loc: '5183' }];

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(PayRateHistoryPanel, props)); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}

describe('PayRateHistoryPanel -- date-range selector + loc-scoped pay load', () => {
  let container, root;
  afterEach(() => {
    act(() => { root?.unmount(); }); container?.remove();
    loadLifeLenzShiftPayMock.mockClear(); loadLifeLenzShiftAssignmentsMock.mockClear();
  });

  it('renders a "Crew Window" date-range control with the 4/12/26/52-week presets', async () => {
    ({ container, root } = await mount({ ds: { employeePayRateChanges: [] }, stores: STORES, onClose: () => {} }));
    expect(container.textContent).toContain('Crew Window');
    const select = [...container.querySelectorAll('select')].find(s =>
      [...s.options].some(o => o.textContent === '12 Weeks'));
    expect(select, 'expected the Crew Window <select>').toBeTruthy();
    const labels = [...select.options].map(o => o.textContent);
    expect(labels).toEqual(expect.arrayContaining(['4 Weeks', '12 Weeks', '26 Weeks', '52 Weeks']));
  });

  it('defaults to the real resolved 12-week range, and widening it to 52 weeks re-queries shift assignments with an earlier start date', async () => {
    ({ container, root } = await mount({ ds: { employeePayRateChanges: [] }, stores: STORES, onClose: () => {} }));
    const firstCall = loadLifeLenzShiftAssignmentsMock.mock.calls.at(-1)[0];
    expect(firstCall.start).toBeTruthy();
    expect(firstCall.end).toBeTruthy();

    const select = [...container.querySelectorAll('select')].find(s =>
      [...s.options].some(o => o.textContent === '52 Weeks'));
    await act(async () => {
      select.value = '52w';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const lastCall = loadLifeLenzShiftAssignmentsMock.mock.calls.at(-1)[0];
    expect(new Date(lastCall.start).getTime()).toBeLessThan(new Date(firstCall.start).getTime());
  });

  it('loadLifeLenzShiftPay is called with locs scoped to the panel\'s own stores prop', async () => {
    ({ container, root } = await mount({ ds: { employeePayRateChanges: [] }, stores: STORES, onClose: () => {} }));
    const call = loadLifeLenzShiftPayMock.mock.calls.at(-1)[0];
    expect(call.locs).toEqual(['3708', '5183']);
  });
});
