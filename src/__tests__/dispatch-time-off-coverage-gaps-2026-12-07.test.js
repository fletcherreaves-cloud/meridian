// @vitest-environment happy-dom
// @ts-nocheck
// Time Off "Teams" -- Coverage Gaps (owner ask, 2026-12-07 -- both `time_off_approval_routing`
// and `time_off_temp_coverage` are essentially empty while the owner populates real Teams
// assignments by hand; he wants a quick way to see which stores/patches still have NO active
// Primary approver so he can fill the gaps systematically). See
// memory/finding-time-off-coverage-gaps-2026-12-07.md for the exact "what counts as covered"
// definition this proves.
//
// Two tiers:
//   - src/engine/time-off.js's storeCoverageStatus()/computeCoverageGaps() -- pure, per-store
//     resolution logic (no UI).
//   - src/views/time-off.js's AdminRoutingTab -- render-level proof that the Coverage Gaps
//     section actually shows the right stores in the right bucket, and that "Add assignment"
//     actually pre-fills the real add-step form (CLAUDE.md's "would this still pass if the
//     wiring were reverted" bar -- a test that only imports the engine can't tell "built" from
//     "built but never wired into the Teams tab").
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { storeCoverageStatus, computeCoverageGaps } from '../engine/time-off.js';
import { sName, STORE_NAMES, INV_ORG_COORDS } from '../constants.js';
import { buildLocationHierarchy } from '../components/PanelControls.js';

// ============================================================================
// Pure engine logic
// ============================================================================
describe('storeCoverageStatus (pure)', () => {
  const patchByLoc = { '3708': 'PatchA', '24471': 'PatchA', '5985': 'PatchB' };

  it('a store with no routing row and no temp coverage is a real gap ("none")', () => {
    expect(storeCoverageStatus('6178', { routingRows: [], tempCoverageRows: [], patchByLoc })).toBe('none');
  });

  it('a store covered only by the org-wide default (loc/person_id/patch all null) is "default"', () => {
    const routingRows = [{ loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'org-1' }];
    expect(storeCoverageStatus('6178', { routingRows, patchByLoc })).toBe('default');
  });

  it('a store with its own real store-level Primary row is "specific", even alongside an org default', () => {
    const routingRows = [
      { loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'org-1' },
      { loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: 'store-1' },
    ];
    expect(storeCoverageStatus('3708', { routingRows, patchByLoc })).toBe('specific');
  });

  it('a store covered by a patch-level Primary row, resolved via the live patchByLoc map, is "specific"', () => {
    const routingRows = [{ loc: null, personId: null, patch: 'PatchA', stepOrder: 1, approverPersonId: 'patch-1' }];
    expect(storeCoverageStatus('24471', { routingRows, patchByLoc })).toBe('specific');
  });

  it('a store covered by a patch-level row only via its stored patchLocs snapshot (patchByLoc stale/omitted) is still "specific"', () => {
    const routingRows = [{ loc: null, personId: null, patch: 'StalePatchId', patchLocs: ['5985'], stepOrder: 1, approverPersonId: 'patch-1' }];
    expect(storeCoverageStatus('5985', { routingRows, patchByLoc: {} })).toBe('specific');
  });

  it('active temp coverage (store scope) makes a store "specific"', () => {
    const tempCoverageRows = [{ scopeType: 'store', loc: '6178', startDate: '2026-01-01', endDate: '2099-01-01', coveringPersonId: 'temp-1' }];
    expect(storeCoverageStatus('6178', { tempCoverageRows, asOfDate: new Date('2026-12-07') })).toBe('specific');
  });

  it('an EXPIRED temp coverage row does not count -- resolution falls through to whatever permanent coverage exists (none here)', () => {
    const tempCoverageRows = [{ scopeType: 'store', loc: '6178', startDate: '2020-01-01', endDate: '2020-01-02', coveringPersonId: 'temp-1' }];
    expect(storeCoverageStatus('6178', { tempCoverageRows, asOfDate: new Date('2026-12-07') })).toBe('none');
  });

  it('a PERSON-level routing row does not, by itself, count toward covering a whole store', () => {
    const routingRows = [{ loc: null, personId: 'u1', patch: null, stepOrder: 1, approverPersonId: 'personal-1' }];
    expect(storeCoverageStatus('6178', { routingRows })).toBe('none');
  });

  it('a Secondary-only row (step_order 2, no step 1) does not count as Primary coverage', () => {
    const routingRows = [{ loc: '6178', personId: null, patch: null, stepOrder: 2, approverPersonId: 'secondary-only' }];
    expect(storeCoverageStatus('6178', { routingRows })).toBe('none');
  });
});

describe('computeCoverageGaps (pure) -- a whole store list, bucketed', () => {
  const locs = ['3708', '24471', '5985', '6178'];

  it('buckets specific / default-only / no-coverage correctly when an org default exists', () => {
    const routingRows = [
      { loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'org-1' },
      { loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: 'store-1' },
    ];
    const gaps = computeCoverageGaps(locs, { routingRows, patchByLoc: {} });
    expect(gaps.specific).toEqual(['3708']);
    expect(gaps.defaultOnly.sort()).toEqual(['24471', '5985', '6178'].sort());
    expect(gaps.noCoverage).toEqual([]);
  });

  it('with no org default at all, every otherwise-uncovered store is a real gap', () => {
    const routingRows = [{ loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: 'store-1' }];
    const gaps = computeCoverageGaps(locs, { routingRows, patchByLoc: {} });
    expect(gaps.specific).toEqual(['3708']);
    expect(gaps.defaultOnly).toEqual([]);
    expect(gaps.noCoverage.sort()).toEqual(['24471', '5985', '6178'].sort());
  });
});

// ============================================================================
// Render-level: the Coverage Gaps section inside AdminRoutingTab
// ============================================================================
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

// Real stores, resolved through the SAME buildLocationHierarchy()/supervisorOf() the app itself
// uses (measured directly rather than assumed -- INV_ORG_COORDS's static `sup` field is only a
// fallback, supervisorOf() can override it live, so this is computed, not hardcoded from the
// static table). 3708 and 24471 share a real patch; 5183 does not.
const _tree = buildLocationHierarchy(Object.keys(STORE_NAMES).map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);
const _coveredStoreLoc = '3708';
const _patchId = (_tree.patches.find(p => p.locs.includes(_coveredStoreLoc)) || {}).id;
const _gapStoreLoc = (_tree.patches.find(p => p.id === _patchId) || {}).locs.find(l => l !== _coveredStoreLoc);
if (!_patchId || !_gapStoreLoc) throw new Error('Test fixture assumption broke: 3708 no longer shares a real patch with a second store -- re-pick fixture locs.');

const roster = [
  { key: 'r1', personId: 'approver-1', name: 'Pat Approver', role: 'gm', loc: _coveredStoreLoc, personKey: 'pk1' },
  { key: 'r2', personId: 'approver-2', name: 'Sam Secondary', role: 'area_supervisor', loc: null, personKey: 'pk2' },
];

function gapsCard(container) {
  return container.querySelector('[data-coverage-gaps]');
}

describe('AdminRoutingTab -- Coverage Gaps section', () => {
  it('a store with no routing row and no temp coverage shows up as a gap (default "no coverage" view)', async () => {
    const routing = [{ id: 'row-1', loc: _coveredStoreLoc, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null }];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const card = gapsCard(container);
    expect(card).toBeTruthy();
    expect(card.textContent).toContain(sName(_gapStoreLoc));
  });

  it('a store with a real Primary step is NOT listed as a gap, in either view', async () => {
    const routing = [{ id: 'row-1', loc: _coveredStoreLoc, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null }];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const card = gapsCard(container);
    expect(card.textContent).not.toContain(sName(_coveredStoreLoc));

    // Switch to the "org-wide default only" view -- the covered store must stay absent there too.
    const toggleBtn = [...card.querySelectorAll('button')].find(b => b.textContent.includes('Org-wide default only'));
    await act(async () => { toggleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(gapsCard(container).textContent).not.toContain(sName(_coveredStoreLoc));
  });

  it('a store covered ONLY by the org-wide default shows up under "Org-wide default only", not under "No coverage at all" -- proving the chosen definition, not just that something renders', async () => {
    const routing = [
      { id: 'row-org', loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null },
      { id: 'row-store', loc: _coveredStoreLoc, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-2', escalateAfterHours: null },
    ];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const card = gapsCard(container);

    // Default "no coverage at all" view: with an org default present, NOTHING is a real gap.
    expect(card.textContent).toContain('No coverage at all (0)');
    expect(card.textContent).not.toContain(sName(_gapStoreLoc));

    // Toggle to "org-wide default only" -- the store with no specific assignment must now appear.
    const toggleBtn = [...card.querySelectorAll('button')].find(b => b.textContent.includes('Org-wide default only'));
    await act(async () => { toggleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const afterToggle = gapsCard(container);
    expect(afterToggle.textContent).toContain(sName(_gapStoreLoc));
    // The specifically-covered store must still never appear, in this view either.
    expect(afterToggle.textContent).not.toContain(sName(_coveredStoreLoc));
  });

  it('clicking "Add assignment →" on a store gap pre-fills the add-step form with that store selected', async () => {
    const routing = [{ id: 'row-1', loc: _coveredStoreLoc, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null }];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const addBtn = gapsCard(container).querySelector(`[data-gap-add-store="${_gapStoreLoc}"]`);
    expect(addBtn).toBeTruthy();
    await act(async () => { addBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    // The "Add a team assignment" form's Scope picker must now read Store, with a Store <select>
    // showing this exact loc selected.
    const scopeButtons = [...container.querySelectorAll('button')].filter(b => ['Org-wide default', 'Store', 'Patch', 'Individual'].includes(b.textContent));
    const storeScopeBtn = scopeButtons.find(b => b.textContent === 'Store');
    expect(storeScopeBtn).toBeTruthy();
    // active styling uses var(--accent); simplest direct proof is the rendered <select> itself.
    const storeSelect = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === _gapStoreLoc));
    expect(storeSelect).toBeTruthy();
    expect(storeSelect.value).toBe(_gapStoreLoc);
  });

  it('clicking "Add assignment for patch →" pre-fills the add-step form with that patch selected', async () => {
    const routing = [];
    const { container } = await mount(h(AdminRoutingTab, { routing, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    const patchAddBtn = gapsCard(container).querySelector(`[data-gap-add-patch="${_patchId}"]`);
    expect(patchAddBtn).toBeTruthy();
    await act(async () => { patchAddBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const patchSelect = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === _patchId));
    expect(patchSelect).toBeTruthy();
    expect(patchSelect.value).toBe(_patchId);
  });

  it('recomputes live from props, with no separate fetch -- adding a routing row via a re-render removes that store from the gap list', async () => {
    const { container, root } = await mount(h(AdminRoutingTab, { routing: [], roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] }));
    expect(gapsCard(container).textContent).toContain(sName(_gapStoreLoc));

    const routingNow = [{ id: 'row-new', loc: _gapStoreLoc, personId: null, patch: null, stepOrder: 1, approverPersonId: 'approver-1', escalateAfterHours: null }];
    await act(async () => { root.render(h(AdminRoutingTab, { routing: routingNow, roster, profiles: [], onChanged: vi.fn(), staffAssignments: [] })); });
    expect(gapsCard(container).textContent).not.toContain(sName(_gapStoreLoc));
  });
});
