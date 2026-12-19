// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Users tab: DM/SM tier filter pills (owner ask, 2026-12-08: "need to add sort pill for
// department manager/assistant manager and one for shift manager (cert. swing manager)").
//
// These are deliberately NOT the existing Meridian `role` pills (gm/area_supervisor/sm_am_dm/
// manager/office_staff/om/do/vp, gated by presentRoles). The real Department Manager / Assistant
// Manager / Shift Manager / Cert. Swing Manager population is almost entirely
// buildEligibleRoster()'s branch-3 LifeLenz-only rows -- active employees who've never logged
// into Meridian -- which carry `role: null` by construction (see engine/time-off.js's roster
// builder, section "3) LifeLenz roster rows that matched nobody above yet"). A role-based pill
// can never surface them no matter how many real DMs/SMs exist, because that field is simply
// unset. The real signal is the LifeLenz job-title code via rosterTierOf()/JOB_TIER
// (lifelenz-shift-jobs.js) -- the SAME tiering the existing "Group by tier" view and each row's
// own tier label already use -- so these two new pills filter on tier, not role.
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

import { AdminUsersTab } from '../views/time-off.js';

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const baseProps = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {} };

// jobTitleCode values are MANAGER_JOB_CODES (engine/time-off.js): '00641' GM, '00647' Cert. Swing
// Mgr. (SM tier), '00739' Shift Manager Trainee (SM tier), '10001' Dept Mgr I (DM tier).
const roster = [
  { key: 'gm', personId: 'p-gm', personKey: 'geid-gm', name: 'Gina GM', role: 'gm', loc: '3708', jobTitleCode: '00641' },
  { key: 'as', personId: 'p-as', personKey: 'geid-as', name: 'Alex Supervisor', role: 'area_supervisor', loc: null, jobTitleCode: null },
];

// 2026-12-19: the Users list is accounts plus staged invites, so the SM/DM-tier people here are staged
// invites carrying their job code (pending_invites.staged_job_code), not LifeLenz-only roster rows.
const pendingInvites = [
  { email: 'sam@x.com', role: 'sm_am_dm', stagedName: 'Sam Swing', stagedLoc: '3708', stagedJobCode: '00647', consumedAt: null },
  { email: 'dee@x.com', role: 'sm_am_dm', stagedName: 'Dee Dept', stagedLoc: '3708', stagedJobCode: '10001', consumedAt: null },
];

const rosterNoTierPeople = [
  { key: 'as', personId: 'p-as', personKey: 'geid-as', name: 'Alex Supervisor', role: 'area_supervisor', loc: null, jobTitleCode: null },
];

describe('AdminUsersTab -- DM/SM tier filter pills (2026-12-08)', () => {
  it('shows a "Dept. Mgr / Asst. Mgr" pill and a "Shift Mgr (Cert. Swing Mgr)" pill when the roster has people in those tiers', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites }));
    const pillLabels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(pillLabels).toContain('Dept. Mgr / Asst. Mgr');
    expect(pillLabels).toContain('Shift Mgr (Cert. Swing Mgr)');
  });

  it('does NOT show either tier pill when nobody in the roster is in that tier (never a dead filter)', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster: rosterNoTierPeople }));
    const pillLabels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(pillLabels).not.toContain('Dept. Mgr / Asst. Mgr');
    expect(pillLabels).not.toContain('Shift Mgr (Cert. Swing Mgr)');
  });

  it('clicking the "Dept. Mgr / Asst. Mgr" pill filters to only the DM-tier staged invite', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites }));
    const dmBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Dept. Mgr / Asst. Mgr');
    await act(async () => { dmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Dee Dept');
    expect(container.textContent).not.toContain('Gina GM');
    expect(container.textContent).not.toContain('Sam Swing');
    expect(container.textContent).not.toContain('Alex Supervisor');
  });

  it('clicking the "Shift Mgr (Cert. Swing Mgr)" pill filters to only the SM-tier staged invite', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites }));
    const smBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Shift Mgr (Cert. Swing Mgr)');
    await act(async () => { smBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Sam Swing');
    expect(container.textContent).not.toContain('Gina GM');
    expect(container.textContent).not.toContain('Dee Dept');
    expect(container.textContent).not.toContain('Alex Supervisor');
  });

  it('existing role pills (e.g. "AS (Area Supervisor)") still work unchanged alongside the new tier pills', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, pendingInvites }));
    const asBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'AS (Area Supervisor)');
    expect(asBtn, 'AS role pill not found').toBeTruthy();
    await act(async () => { asBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Alex Supervisor');
    expect(container.textContent).not.toContain('Gina GM');
    expect(container.textContent).not.toContain('Dee Dept');
    expect(container.textContent).not.toContain('Sam Swing');
  });
});
