// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-17: replace Daily Activity Feed's bare native date input with the house
// control (DayStepper) -- previous/next day arrows around the calendar picker. Rendered through
// the real LiveOpsTab so a revert of the call-site wiring fails these (not just the pure helper).
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadCalls = [];
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDailyActivity: async ({ date }) => {
      loadCalls.push(date);
      return [{ loc: '0003708', dt: date, hour_slot: '06:00', product_sales: 500, mean_sales: 500 }];
    },
    loadLifelenzDarFreshness: async () => null,
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { LiveOpsTab } = await import('../views/signals.js');
const { shiftIsoDay } = await import('../components/PanelControls.js');

let container, root;
afterEach(() => { if (root) { act(() => root.unmount()); container.remove(); root = null; } loadCalls.length = 0; });

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(LiveOpsTab, { darRows: [], refreshDar: () => {} })); });
  await act(async () => {});
}
const q = (label) => container.querySelector(`button[aria-label="${label}"]`);
const dateVal = () => container.querySelector('input[type="date"]').value;

describe('shiftIsoDay', () => {
  it('steps across month, year and DST boundaries', () => {
    expect(shiftIsoDay('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftIsoDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftIsoDay('2026-03-08', 1)).toBe('2026-03-09');
    expect(shiftIsoDay('2026-11-01', 1)).toBe('2026-11-02');
  });
});

describe('Daily Activity Feed day stepper', () => {
  it('renders the picker with both arrows; next is disabled on today', async () => {
    await mount();
    expect(container.querySelector('input[type="date"]')).toBeTruthy();
    expect(q('Previous day')).toBeTruthy();
    expect(q('Next day').disabled).toBe(true);
  });

  it('previous steps one day back and loads exactly that date once; next returns', async () => {
    await mount();
    const today = dateVal();
    loadCalls.length = 0;
    await act(async () => { q('Previous day').click(); });
    const prev = shiftIsoDay(today, -1);
    expect(dateVal()).toBe(prev);
    expect(loadCalls).toEqual([prev]);
    expect(q('Next day').disabled).toBe(false);
    await act(async () => { q('Next day').click(); });
    expect(dateVal()).toBe(today);
    expect(q('Next day').disabled).toBe(true);
  });
});
