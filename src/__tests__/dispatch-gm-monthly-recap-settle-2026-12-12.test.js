// @vitest-environment happy-dom
// @ts-nocheck
// GM Monthly Recap -- Settle/Lock + Refresh (owner ask, 2026-12-12, mid-flight follow-up to the
// base build: "add a refresh button... but we need to guard against it being changed after the
// numbers are committed and settled on after pac numbers come back").
//
// Real problem this closes: computeMonthlyRecap() is a pure function of whatever `ds` currently
// holds -- its auto/visit results were never frozen anywhere, so a later correction/backfill to
// any underlying stream would silently move an already-paid-out month's numbers the next time
// anyone opened it. "Settle" freezes the current compute into `computed_snapshot` (schema-gm-
// monthly-recap-settle-2026-12-12.sql) and locks every input; "Unsettle" is the explicit,
// deliberate escape hatch for a real correction. Mounts the REAL MonthlyEntryTab (this repo's
// "verification must touch the call site" standing rule) with a mocked lib/supabase.js, same
// pattern as every other view test in this repo that needs to control what a load/save call
// resolves to.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const loadGmMonthlyRecap = vi.fn();
const saveGmMonthlyRecapInputs = vi.fn().mockResolvedValue({ ok: true, manualInputs: {} });
const loadGmMonthlyRecapsForLocs = vi.fn().mockResolvedValue([]);
const settleGmMonthlyRecap = vi.fn().mockResolvedValue({ ok: true });
const unsettleGmMonthlyRecap = vi.fn().mockResolvedValue({ ok: true });

vi.mock('../lib/supabase.js', () => ({
  loadGmMonthlyRecap: (...a) => loadGmMonthlyRecap(...a),
  saveGmMonthlyRecapInputs: (...a) => saveGmMonthlyRecapInputs(...a),
  loadGmMonthlyRecapsForLocs: (...a) => loadGmMonthlyRecapsForLocs(...a),
  settleGmMonthlyRecap: (...a) => settleGmMonthlyRecap(...a),
  unsettleGmMonthlyRecap: (...a) => unsettleGmMonthlyRecap(...a),
}));

const { GmMonthlyRecapPanel } = await import('../views/gm-monthly-recap.js');

let container, root;
beforeEach(() => {
  vi.clearAllMocks();
  loadGmMonthlyRecap.mockResolvedValue(null);
  saveGmMonthlyRecapInputs.mockResolvedValue({ ok: true, manualInputs: {} });
  settleGmMonthlyRecap.mockResolvedValue({ ok: true });
  unsettleGmMonthlyRecap.mockResolvedValue({ ok: true });
  // window.confirm -- settle()/unsettle() both gate on it, same house convention every other
  // one-way-feeling action in this app already uses. Default to "yes" so a test only overrides
  // this when it specifically wants to exercise the cancel path.
  window.confirm = vi.fn(() => true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

function findButton(text) {
  return [...container.querySelectorAll('button')].find(b => b.textContent === text);
}
// Result-column inputs only -- excludes the top "Store" <select>, which must stay enabled even
// when settled (navigating to look at a DIFFERENT store/month is always allowed; only the
// SETTLED month's own result fields are locked). passFailInput's <select> always has a
// blank-value '—' option first; the Store picker's first option is always a real loc code, never
// empty -- that's the reliable way to tell them apart here.
function resultInputs() {
  const numberInputs = [...container.querySelectorAll('input[type="number"]')];
  const resultSelects = [...container.querySelectorAll('select')].filter(s => s.options[0]?.value === '');
  return [...numberInputs, ...resultSelects];
}
async function mountPanel() {
  await act(async () => { root.render(React.createElement(GmMonthlyRecapPanel, { ds: {}, userId: 'u1' })); });
}

describe('GM Monthly Recap -- not yet settled', () => {
  it('shows Refresh, Save progress, and Settle; no Unsettle; no settled banner', async () => {
    await mountPanel();
    expect(findButton('🔄 Refresh')).toBeTruthy();
    expect(findButton('Save progress')).toBeTruthy();
    expect(findButton('🔒 Settle')).toBeTruthy();
    expect(findButton('🔓 Unsettle to correct')).toBeFalsy();
    expect(container.textContent).not.toContain('🔒 Settled');
  });

  it('every result input is enabled (not disabled)', async () => {
    await mountPanel();
    const inputs = resultInputs();
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.every(i => !i.disabled)).toBe(true);
  });

  it('Refresh re-calls loadGmMonthlyRecap for the current store/month', async () => {
    await mountPanel();
    loadGmMonthlyRecap.mockClear();
    await act(async () => { findButton('🔄 Refresh').click(); });
    expect(loadGmMonthlyRecap).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Refreshed.');
  });

  it('Settle asks for confirmation, then calls settleGmMonthlyRecap with a real snapshot and flips the UI to settled', async () => {
    await mountPanel();
    await act(async () => { findButton('🔒 Settle').click(); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(settleGmMonthlyRecap).toHaveBeenCalledTimes(1);
    const call = settleGmMonthlyRecap.mock.calls[0][0];
    expect(call.settledBy).toBe('u1');
    expect(Array.isArray(call.computedSnapshot)).toBe(true);
    expect(call.computedSnapshot.length).toBeGreaterThan(0);
    expect(container.textContent).toContain('🔒 Settled');
    expect(findButton('🔒 Settle')).toBeFalsy();
    expect(findButton('🔓 Unsettle to correct')).toBeTruthy();
  });

  it('declining the Settle confirmation does nothing', async () => {
    window.confirm = vi.fn(() => false);
    await mountPanel();
    await act(async () => { findButton('🔒 Settle').click(); });
    expect(settleGmMonthlyRecap).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('🔒 Settled');
  });
});

describe('GM Monthly Recap -- already settled', () => {
  beforeEach(() => {
    loadGmMonthlyRecap.mockResolvedValue({
      loc: '3708', year: new Date().getFullYear(), month: new Date().getMonth() + 1,
      manualInputs: { pac: 10 }, updatedAt: '2026-12-01T00:00:00Z',
      settledAt: '2026-12-10T00:00:00Z', settledBy: 'u1',
      computedSnapshot: [{ id: 'pac', result: 10, target: null, points: 10 }],
    });
  });

  it('shows the Settled banner, Unsettle button, and hides Refresh/Save/Settle', async () => {
    await mountPanel();
    expect(container.textContent).toContain('🔒 Settled');
    expect(findButton('🔓 Unsettle to correct')).toBeTruthy();
    expect(findButton('🔄 Refresh')).toBeFalsy();
    expect(findButton('Save progress')).toBeFalsy();
    expect(findButton('🔒 Settle')).toBeFalsy();
  });

  it('every result input renders disabled', async () => {
    await mountPanel();
    const inputs = resultInputs();
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.every(i => i.disabled)).toBe(true);
  });

  it('renders from the frozen snapshot, not a fresh compute -- the PAC line shows the snapshot\'s own points even though recap.lines would otherwise recompute', async () => {
    await mountPanel();
    // The mocked snapshot staged pac:10pts explicitly -- confirms the view is reading
    // recapFromSnapshot()'s output, not re-deriving from draftInputs/ds.
    expect(container.textContent).toContain('+10');
  });

  it('Unsettle asks for confirmation, then calls unsettleGmMonthlyRecap and flips the UI back open', async () => {
    await mountPanel();
    await act(async () => { findButton('🔓 Unsettle to correct').click(); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(unsettleGmMonthlyRecap).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('🔒 Settled');
    expect(findButton('🔒 Settle')).toBeTruthy();
    expect(findButton('🔄 Refresh')).toBeTruthy();
  });

  it('declining the Unsettle confirmation leaves the month locked', async () => {
    window.confirm = vi.fn(() => false);
    await mountPanel();
    await act(async () => { findButton('🔓 Unsettle to correct').click(); });
    expect(unsettleGmMonthlyRecap).not.toHaveBeenCalled();
    expect(container.textContent).toContain('🔒 Settled');
  });
});
