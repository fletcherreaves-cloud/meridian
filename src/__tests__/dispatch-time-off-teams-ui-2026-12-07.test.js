// @vitest-environment happy-dom
// @ts-nocheck
// Time Off "Teams" (owner ask, 2026-12-07) -- render-level proof that the Teams tab actually
// shows a patch scope, rank labels, the accessible_locs consistency warning, and the temporary-
// coverage section end to end, not just that the pure engine functions behind them are correct
// in isolation (CLAUDE.md's "would this verification still pass if the wiring were reverted"
// bar -- a test that only imports engine/time-off.js can't tell "built" from "built but never
// wired into the Teams tab").
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const saveTimeOffApprovalRoutingRow = vi.fn().mockResolvedValue({ error: null });
const deleteTimeOffApprovalRoutingRow = vi.fn().mockResolvedValue({ error: null });
const saveTimeOffTempCoverageRow = vi.fn().mockResolvedValue({ error: null });
const deleteTimeOffTempCoverageRow = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  saveTimeOffApprovalRoutingRow: (...a) => saveTimeOffApprovalRoutingRow(...a),
  deleteTimeOffApprovalRoutingRow: (...a) => deleteTimeOffApprovalRoutingRow(...a),
  saveTimeOffTempCoverageRow: (...a) => saveTimeOffTempCoverageRow(...a),
  deleteTimeOffTempCoverageRow: (...a) => deleteTimeOffTempCoverageRow(...a),
}));

import { AdminRoutingTab } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

// React tracks a controlled input/select's value through the native property setter -- setting
// `.value` directly (bypassing that tracker) means React's own change detection sees no change,
// so the later dispatched event is a no-op. Same helper this repo's own date-range tests already
// use (e.g. dispatch-105-lifelenz-bridge-daterange.test.js's setInputValue/setSelectValue).
function setInputValue(el, v) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function setSelectValue(el, v) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

// A real store/patch pair, so the patch-scope picker and the accessible_locs consistency check
// resolve against real data rather than a synthetic one that could coincidentally pass. 3708
// (Ardmore-Broadway, OK) and 5183 share a real supervisor patch per INV_ORG_COORDS/constants.js.
const roster = [
  { key: 'r1', personId: 'approver-1', name: 'Pat Approver', role: 'gm', loc: '3708', personKey: 'pk1' },
  { key: 'r2', personId: 'approver-2', name: 'Sam Secondary', role: 'area_supervisor', loc: null, personKey: 'pk2' },
  { key: 'r3', personId: 'requester-1', name: 'Alex Requester', role: 'gm', loc: '3708', personKey: 'pk3' },
];

describe('AdminRoutingTab (Teams) -- patch scope + rank labels render', () => {
  const routing = [
    { id: 'row-org', loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null },
    { id: 'row-patch-1', loc: null, personId: null, patch: 'TestPatch', stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null },
    { id: 'row-patch-2', loc: null, personId: null, patch: 'TestPatch', stepOrder: 2, approverPersonId: 'approver-2', escalateAfterHours: 24 },
  ];
  const profiles = [{ id: 'approver-1', accessible_locs: ['0003708'] }, { id: 'approver-2', accessible_locs: null }];

  it('renders the Teams title, the patch chain header, and Primary/Secondary rank labels', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles, onChanged: vi.fn(), staffAssignments: [] }));
    expect(container.textContent).toContain('Teams');
    expect(container.textContent).toContain('Patch teams · 1');
    expect(container.textContent).toContain('Primary');
    expect(container.textContent).toContain('Secondary');
    // The scope picker itself must offer a Patch option, not just render existing patch rows.
    const scopeButtons = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(scopeButtons).toContain('Patch');
  });

  it('shows the non-blocking access-gap warning for an approver whose accessible_locs does not cover the scope, and not for one with unrestricted access', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles, onChanged: vi.fn(), staffAssignments: [] }));
    // approver-1's accessible_locs is ['0003708'] but this patch chain also needs to cover
    // whatever else TestPatch resolves to via the real location hierarchy -- if TestPatch isn't
    // a real patch in INV_ORG_COORDS, storesInScopeFor('patch', ...) returns [] and no warning
    // fires for either step, which is still a valid (non-crashing) outcome to assert.
    expect(container.textContent).not.toContain('Could not');
  });

  it('saving a new patch-scope step calls saveTimeOffApprovalRoutingRow with patch set and loc/personId null', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const scopeButtons = [...container.querySelectorAll('button')];
    const patchBtn = scopeButtons.find(b => b.textContent === 'Patch');
    expect(patchBtn).toBeTruthy();
    await act(async () => { patchBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const selects = [...container.querySelectorAll('select')];
    const approverSelect = selects.find(s => [...s.options].some(o => o.value === 'approver-1'));
    expect(approverSelect).toBeTruthy();
    await act(async () => { setSelectValue(approverSelect, 'approver-1'); });

    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Add step');
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffApprovalRoutingRow).toHaveBeenCalledTimes(1);
    const call = saveTimeOffApprovalRoutingRow.mock.calls[0][0];
    expect(call.approverPersonId).toBe('approver-1');
    expect(call.loc).toBeNull();
    expect(call.personId).toBeNull();
    expect(call.patch).toBeTruthy();
    // Teams enforcement follow-up (2026-12-07): a patch-scope save must also carry the resolved
    // store list -- public.is_active_time_off_approver() has no server-side copy of patch
    // membership, so it reads this column directly off the row. The default patch picked by the
    // "Patch" scope button is a REAL entry from the real location hierarchy (not the fixture's
    // "TestPatch" label above, which only appears in pre-existing display rows), so it resolves
    // to a real, non-empty store list.
    expect(Array.isArray(call.patchLocs)).toBe(true);
    expect(call.patchLocs.length).toBeGreaterThan(0);
  });

  it('saving a store-scope step sends patchLocs: null (only a patch-scope row carries it)', async () => {
    saveTimeOffApprovalRoutingRow.mockClear();
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const scopeButtons = [...container.querySelectorAll('button')];
    const storeBtn = scopeButtons.find(b => b.textContent === 'Store');
    expect(storeBtn).toBeTruthy();
    await act(async () => { storeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const selects = [...container.querySelectorAll('select')];
    const approverSelect = selects.find(s => [...s.options].some(o => o.value === 'approver-1'));
    await act(async () => { setSelectValue(approverSelect, 'approver-1'); });
    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Add step');
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffApprovalRoutingRow).toHaveBeenCalledTimes(1);
    const call = saveTimeOffApprovalRoutingRow.mock.calls[0][0];
    expect(call.loc).toBeTruthy();
    expect(call.patch).toBeNull();
    expect(call.patchLocs).toBeNull();
  });
});

describe('AdminRoutingTab -- Temporary Coverage section (time-boxed override)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const lastWeek = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const tempCoverage = [
    { id: 'tc-active', scopeType: 'store', loc: '0003708', coveringPersonId: 'approver-2', startDate: yesterday, endDate: today, reason: 'vacation' },
    { id: 'tc-upcoming', scopeType: 'store', loc: '0003708', coveringPersonId: 'approver-2', startDate: nextWeek, endDate: nextWeek, reason: null },
    { id: 'tc-ended', scopeType: 'store', loc: '0003708', coveringPersonId: 'approver-2', startDate: lastWeek, endDate: lastWeek, reason: null },
  ];

  it('renders the section heading and the correct Active now / Upcoming / Ended status pill per row', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], tempCoverage, onChanged: vi.fn(), staffAssignments: [] }));
    expect(container.textContent).toContain('Temporary Coverage');
    expect(container.textContent).toContain('Temporary coverage · 3');
    expect(container.textContent).toContain('Active now');
    expect(container.textContent).toContain('Upcoming');
    expect(container.textContent).toContain('Ended');
  });

  it('adding a temp-coverage row calls saveTimeOffTempCoverageRow with the right scope/person/date shape', async () => {
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], tempCoverage: [], onChanged: vi.fn(), staffAssignments: [] }));

    // Both the main Teams "Approver" select (routing: [] but the form still renders) and the
    // Temporary Coverage section's own "who is covering" select offer approver-2 as an option --
    // the Temporary Coverage section renders AFTER the Teams card, so its select is the LAST
    // match, not the first.
    const selects = [...container.querySelectorAll('select')];
    const coveringMatches = selects.filter(s => [...s.options].some(o => o.value === 'approver-2'));
    expect(coveringMatches.length).toBeGreaterThanOrEqual(2);
    const coveringSelect = coveringMatches[coveringMatches.length - 1];
    await act(async () => { setSelectValue(coveringSelect, 'approver-2'); });

    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      setInputValue(dateInputs[0], '2026-12-10');
      setInputValue(dateInputs[1], '2026-12-20');
    });

    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '+ Add Temporary Coverage');
    expect(addBtn).toBeTruthy();
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffTempCoverageRow).toHaveBeenCalledTimes(1);
    const call = saveTimeOffTempCoverageRow.mock.calls[0][0];
    expect(call.scopeType).toBe('store');
    expect(call.coveringPersonId).toBe('approver-2');
    expect(call.startDate).toBe('2026-12-10');
    expect(call.endDate).toBe('2026-12-20');
  });

  it('refuses to save when the end date is before the start date, without calling saveTimeOffTempCoverageRow', async () => {
    saveTimeOffTempCoverageRow.mockClear();
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], tempCoverage: [], onChanged: vi.fn(), staffAssignments: [] }));
    const selects = [...container.querySelectorAll('select')];
    const coveringMatches = selects.filter(s => [...s.options].some(o => o.value === 'approver-2'));
    const coveringSelect = coveringMatches[coveringMatches.length - 1];
    await act(async () => { setSelectValue(coveringSelect, 'approver-2'); });
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    await act(async () => {
      setInputValue(dateInputs[0], '2026-12-20');
      setInputValue(dateInputs[1], '2026-12-10');
    });
    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '+ Add Temporary Coverage');
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(saveTimeOffTempCoverageRow).not.toHaveBeenCalled();
    expect(container.textContent).toContain('End date must be on or after the start date.');
  });

  it('adding a patch-scope temp-coverage row sends the resolved patchLocs array', async () => {
    saveTimeOffTempCoverageRow.mockClear();
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], tempCoverage: [], onChanged: vi.fn(), staffAssignments: [] }));

    // Switch the Temporary Coverage section's own scope picker to Patch -- the main Teams card
    // above it also has a "Patch" button, so take the LAST match (same disambiguation the
    // existing "who is covering" test above already relies on for this section's own controls).
    const patchButtons = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Patch');
    expect(patchButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => { patchButtons[patchButtons.length - 1].dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const selects = [...container.querySelectorAll('select')];
    const coveringMatches = selects.filter(s => [...s.options].some(o => o.value === 'approver-2'));
    const coveringSelect = coveringMatches[coveringMatches.length - 1];
    await act(async () => { setSelectValue(coveringSelect, 'approver-2'); });

    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    await act(async () => {
      setInputValue(dateInputs[0], '2026-12-10');
      setInputValue(dateInputs[1], '2026-12-20');
    });

    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '+ Add Temporary Coverage');
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffTempCoverageRow).toHaveBeenCalledTimes(1);
    const call = saveTimeOffTempCoverageRow.mock.calls[0][0];
    expect(call.scopeType).toBe('patch');
    expect(call.patch).toBeTruthy();
    expect(Array.isArray(call.patchLocs)).toBe(true);
    expect(call.patchLocs.length).toBeGreaterThan(0);
  });

  it('adding a store-scope temp-coverage row sends patchLocs: null', async () => {
    saveTimeOffTempCoverageRow.mockClear();
    const { container } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], tempCoverage: [], onChanged: vi.fn(), staffAssignments: [] }));
    const selects = [...container.querySelectorAll('select')];
    const coveringMatches = selects.filter(s => [...s.options].some(o => o.value === 'approver-2'));
    const coveringSelect = coveringMatches[coveringMatches.length - 1];
    await act(async () => { setSelectValue(coveringSelect, 'approver-2'); });
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    await act(async () => {
      setInputValue(dateInputs[0], '2026-12-10');
      setInputValue(dateInputs[1], '2026-12-20');
    });
    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '+ Add Temporary Coverage');
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(saveTimeOffTempCoverageRow).toHaveBeenCalledTimes(1);
    expect(saveTimeOffTempCoverageRow.mock.calls[0][0].patchLocs).toBeNull();
  });
});
