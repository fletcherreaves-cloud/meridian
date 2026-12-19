// @vitest-environment happy-dom
// @ts-nocheck
// [sweep:panel-contract] (multi-select sweep, 2026-12-07) -- time-off.js's AdminUsersTab location
// filter (the roster list, distinct from the sibling "Users & Balances" LocationSelector that
// already shipped with multi:true the same week) IS a genuine multi:true candidate found while
// working through the ~45 un-evaluated `h(LocationSelector,` call sites panel-contract.md's "Not
// wired today" backlog never reached: `scopeLocs` already goes through `locationSelectorLocs`
// directly (pure one-line add), same pattern as its own already-shipped sibling, and narrowing
// the roster to an arbitrary custom combination of stores is a real admin use (e.g. a DO managing
// a non-contiguous patch).
//
// Renders the REAL AdminUsersTab (same mock/baseProps shape time-off-tiers-direct-reports.test.js/
// dispatch-timeoff-last-login-ui-2026-12-07.test.js already established), picks 2 of 3 stores in
// the dropdown multi-select, and confirms the roster narrows to exactly those two.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => {
  const ok = () => vi.fn().mockResolvedValue({ error: null });
  return {
    // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
    // useCustomLocationGroups() hook now reaches through here from any mounted
    // panel that uses LocationSelector's checklist variant.
    loadCustomLocationGroups: async () => [],
    supabase: { auth: { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) }, from: vi.fn() },
    dismissTimeOffException: ok(), saveTimeOffApprovalRoutingRow: ok(), deleteTimeOffApprovalRoutingRow: ok(),
    saveTimeOffBalance: ok(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
    loadTimeOffPolicies: vi.fn(), saveTimeOffPolicies: ok(), loadTimeOffAdmins: vi.fn(), loadTimeOffBalances: vi.fn(),
    loadTimeOffRequests: vi.fn(), submitTimeOffRequest: ok(), decideTimeOffRequest: ok(), cancelTimeOffRequest: ok(),
    awardTimeOff: ok(), getTimeOffOverlapCount: vi.fn(), loadTimeOffApprovalRouting: vi.fn(), loadTimeOffBlackoutDates: vi.fn(),
    loadTimeOffRequestDraft: vi.fn(), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(), loadTimeOffAccountStatus: vi.fn(),
    setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: vi.fn(), undoTimeOffExceptionDismissal: ok(),
    loadTimeOffEligibleProfiles: vi.fn(), loadLifelenzEmployeeRoster: vi.fn(), loadLifelenzEmployeeContact: vi.fn(),
    loadStaffAssignments: vi.fn(), loadLifelenzRosterStatusChanges: vi.fn(), saveTimeOffApprovalSteps: ok(),
    writeTimeOffAuditLog: ok(), saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(),
    savePanelAccessOverridesBatch: ok(), notifyTimeOffEvent: ok(), loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  };
});

import { AdminUsersTab, setTimeOffEnabledStates } from '../views/time-off.js';
import { beforeEach as _beforeEachStates } from 'vitest';
// These tests use Florida stores as sample data; Time Off is Oklahoma-only by default (2026-12-19).
_beforeEachStates(() => setTimeOffEnabledStates(['OK', 'FL']));

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const baseProps = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {} };
const roster = [
  { key: 'gm1', personId: 'p-gm1', personKey: 'geid-gm1', name: 'Gina GM', role: 'gm', loc: '3708' },
  { key: 'gm2', personId: 'p-gm2', personKey: 'geid-gm2', name: 'Kara Keeper', role: 'gm', loc: '5183' },
  { key: 'gm3', personId: 'p-gm3', personKey: 'geid-gm3', name: 'Chip Chief', role: 'gm', loc: '6178' },
];

describe('AdminUsersTab -- multi:true (multi-select sweep, 2026-12-07)', () => {
  it('picking 2 of 3 real stores in the dropdown multi-select narrows the roster to exactly those two', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster }));

    expect(container.textContent).toContain('Gina GM');
    expect(container.textContent).toContain('Kara Keeper');
    expect(container.textContent).toContain('Chip Chief');

    // 2026-12-14 (location-selector rollout) -- converted from variant:'dropdown' (native
    // <select multiple>) to variant:'checklist' (circle rows); pick via the store rows instead.
    // 2026-12-16: the Users toolbar picker is collapsed:true (owner: "fix this location picker"), so the store rows only exist after the trigger is pressed.
    await act(async () => { document.querySelector('[data-location-trigger]').click(); await Promise.resolve(); });
    const storeRows = [...document.querySelector('[data-location-popover]').querySelectorAll('[role="checkbox"][data-kind="store"]')];
    const row3708 = storeRows.find(r => r.textContent.includes('3708'));
    const row5183 = storeRows.find(r => r.textContent.includes('5183'));
    expect(row3708 && row5183, 'expected store circle rows not found').toBeTruthy();
    await act(async () => { row3708.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { row5183.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Gina GM');
    expect(container.textContent).toContain('Kara Keeper');
    expect(container.textContent).not.toContain('Chip Chief');
  });
});
