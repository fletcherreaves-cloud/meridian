// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: approver (non-admin overseer) read-only Settings visibility (owner ask, live,
// 2026-12-08: "we will need to determine what approvers can and can't see in settings"). Full
// reasoning, the exact RBAC decision and judgment calls are in
// memory/finding-approver-settings-visibility-2026-12-08.md -- this file is the regression
// coverage for it.
//
// The gap this closes: an approver (iOversee && !isAdmin -- e.g. a GM who oversees a pending
// request from their own crew, no time_off_admins grant) had NO way to see the policies they
// were approving against -- not the blackout dates, not the carryover/accrual rules, not the
// vacation-lockdown message/status. ApprovalsTab's own blackoutOverrideInfo() only surfaces a
// conflict for the ONE request being decided, never the general policy list (confirmed by
// reading ApprovalsTab fully before writing any code here -- no duplicate surface was built).
//
// The decision: a non-admin approver now reaches the same `settings` tab, but
// AdminSettingsTab renders it in `readOnly` mode -- Grant & Carryover and Blackout Dates only
// (the two reference sections an approver needs to judge a request), never Time Off Admins (who
// holds the admin grant -- purely administrative) or Teams/approval-routing (an approver editing
// their OWN routing chain would be a real conflict of interest). A full Time Off Admin's own
// experience is completely unchanged -- every readOnly default is `false`.
//
// Covers:
//   1. visibleTimeOffTabs() (pure) -- settings now appears for a non-admin overseer too.
//   2. AdminBlackoutsTab -- readOnly renders the list with NO add/edit form and NO row actions;
//      readOnly=false (the default) is byte-identical to before this dispatch.
//   3. AdminGrantCarryoverTab -- readOnly renders the lockdown status + message, the per-title
//      benefit guide, and the carryover/proration summary, with NO inputs and NO Save button;
//      readOnly=false (the default) is unchanged.
//   4. AdminSettingsTab -- readOnly restricts the sub-nav to exactly Grant & Carryover +
//      Blackout Dates (Time Off Admins / Teams never render, even as tab labels); readOnly=false
//      (admin) still gets all four.
//   5. Render-level proof through the REAL consumer (TimeOffPanel + the View As Role sandbox),
//      not just the pure pieces in isolation -- same "would this survive a revert of the wiring"
//      bar this repo's Dev Rules ask for: a real admin "viewing as GM" who oversees a pending
//      request sees a read-only Settings tab with the real policy content on it; the same admin
//      "viewing as GM" with nothing pending sees no Settings tab (and no Approvals tab) at all.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const policiesRef = { current: null };
const blackoutsRef = { current: [] };
const requestsRef = { current: [] };
const meRef = { current: null };

function makeSupabaseMock(profile) {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: profile, error: null }) };
  return { auth: { getUser: () => Promise.resolve({ data: { user: profile ? { id: profile.id } : null } }) }, from: () => chain };
}

vi.mock('../lib/supabase.js', () => ({
  get supabase() { return makeSupabaseMock(meRef.current); },
  loadTimeOffPolicies: vi.fn(async () => policiesRef.current),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn(async () => requestsRef.current),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  cancelTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  awardTimeOff: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffBlackoutDates: vi.fn(async () => blackoutsRef.current),
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null),
  saveTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  clearTimeOffRequestDraft: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAccountStatus: vi.fn().mockResolvedValue([]),
  setTimeOffAccountStatus: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffExceptionDismissals: vi.fn().mockResolvedValue([]),
  dismissTimeOffException: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffExceptionDismissal: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  loadLifelenzRosterStatusChanges: vi.fn().mockResolvedValue(null),
  saveTimeOffApprovalSteps: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  saveTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffApprovalRoutingRow: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffTempCoverage: vi.fn().mockResolvedValue([]),
  saveTimeOffTempCoverageRow: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffTempCoverageRow: vi.fn().mockResolvedValue({ error: null }),
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  loadProfileRosterDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null, id: 'bcr1' }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAuditLog: vi.fn().mockResolvedValue([]),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
  loadOrgEmailDirectory: vi.fn().mockResolvedValue([]),
  saveOrgEmailDirectoryEntry: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffIdentityLinks: vi.fn().mockResolvedValue([]),
  linkTimeOffIdentity: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffIdentityLink: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  loadTimeOffBenefitTiers: vi.fn().mockResolvedValue([]),
  saveTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  saveFeatureRequest: vi.fn().mockResolvedValue({ id: 'fr1' }),
  stagePendingInvite: vi.fn().mockResolvedValue({ error: null }),
  hasTimeOffPin: vi.fn().mockResolvedValue(false),
  setTimeOffPin: vi.fn().mockResolvedValue({ error: null }),
  verifyTimeOffPin: vi.fn().mockResolvedValue({ ok: true }),
  adminForceRelogin: vi.fn().mockResolvedValue({ error: null }),
}));

import {
  visibleTimeOffTabs, AdminBlackoutsTab, AdminGrantCarryoverTab, TimeOffPanel,
} from '../views/time-off.js';

const h = React.createElement;
let roots = [];
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  roots.push({ root, container });
  return { container, root };
}
afterEach(async () => {
  for (const { root, container } of roots) { await act(async () => { root.unmount(); }); container.remove(); }
  roots = [];
});

// ============================================================================
describe('visibleTimeOffTabs -- settings now visible to a non-admin overseer (pure)', () => {
  it('a non-admin overseer gets Approvals AND Settings, nothing else admin-only', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: true });
    expect(tabs.map(t => t.id)).toEqual(['request', 'calendar', 'approvals', 'settings']);
  });

  it('a non-admin, non-overseer still gets neither', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: false, iOversee: false });
    expect(tabs.map(t => t.id)).not.toContain('settings');
    expect(tabs.map(t => t.id)).not.toContain('approvals');
  });

  it('an admin is unaffected -- still gets every flat peer tab', () => {
    const tabs = visibleTimeOffTabs({ isAdmin: true, iOversee: false });
    // 'announcements' added 2026-12-12 (Time Off Announcements dispatch) -- same isAdmin-only tier as users/reports.
    expect(tabs.map(t => t.id)).toEqual(['request', 'calendar', 'approvals', 'users', 'record-vacation', 'reports', 'announcements', 'communications', 'settings']);
  });
});

// ============================================================================
describe('AdminBlackoutsTab readOnly', () => {
  const blackouts = [
    { id: 'b1', loc: null, startDate: '2026-12-20', endDate: '2027-01-02', reason: 'Christmas blackout', overridePersonIds: ['x', 'y'] },
    { id: 'b2', loc: '0003708', startDate: '2026-07-01', endDate: '2026-07-07', reason: null, overridePersonIds: [] },
  ];

  it('readOnly=true shows the list but no add/edit form and no row actions', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts, onChanged: () => {}, readOnly: true }));
    expect(container.textContent).toContain('Christmas blackout');
    expect(container.textContent).toContain('Org-wide');
    expect(container.textContent).toContain('2 people');       // an approver may not be able to see every name
    expect(container.textContent).toContain('No overrides');
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Add Blackout Date'))).toBe(false);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Edit')).toBe(false);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Remove')).toBe(false);
    expect(container.querySelector('input')).toBeNull();
  });

  it('readOnly omitted (false, the default) is unchanged -- full add/edit form and row actions still render', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts, onChanged: () => {} }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Add Blackout Date'))).toBe(true);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Edit')).toBe(true);
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Remove')).toBe(true);
  });
});

// ============================================================================
describe('AdminGrantCarryoverTab readOnly', () => {
  const policies = {
    vacationSelfServiceLocked: true, vacationLockedMessage: 'Talk to your supervisor about vacation changes.',
    carryoverRule: 'capped_carryover', carryoverCapDays: 5, prorationMethod: 'prorated_by_month',
    vacationDaysPerYear: 10, ptoDaysPerYear: 3, grantMonth: 1, grantDay: 1, displayUnit: 'days',
  };

  it('readOnly=true shows the lockdown status + message, carryover cap, and benefit guide -- no inputs, no Save', async () => {
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {}, benefitTiers: [], readOnly: true }));
    expect(container.textContent).toContain('Admin-managed (locked)');
    expect(container.textContent).toContain('Talk to your supervisor about vacation changes.');
    expect(container.textContent).toContain('Capped carryover');
    expect(container.textContent).toContain('5');
    expect(container.textContent).toContain('Prorated by month');
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Save'))).toBe(false);
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Add Category'))).toBe(false);
  });

  it('readOnly=true with the lockdown OFF shows the open-for-self-service state, not the message', async () => {
    const { container } = await mount(h(AdminGrantCarryoverTab, {
      policies: { ...policies, vacationSelfServiceLocked: false }, onChanged: () => {}, benefitTiers: [], readOnly: true,
    }));
    expect(container.textContent).toContain('Self-service (open)');
    expect(container.textContent).not.toContain('Talk to your supervisor about vacation changes.');
  });

  it('readOnly omitted (false, the default) is unchanged -- Save button and editable inputs still render', async () => {
    const { container } = await mount(h(AdminGrantCarryoverTab, { policies, onChanged: () => {}, benefitTiers: [] }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Save defaults'))).toBe(true);
    expect(container.querySelector('textarea')).toBeTruthy(); // the lockdown message field, since the policy above has it on
  });
});

// ============================================================================
// Full render-level proof (owner's own morning verification path): a real Time Off Admin using
// the existing View As Role sandbox to preview a GM's experience. This is the actual consumer
// (TimeOffPanel), not just the pure pieces -- per this repo's own "would this survive a revert of
// the WIRING" standing rule.
describe('TimeOffPanel under View As Role -- the owner\'s own verification path', () => {
  const realAdmin = { id: 'admin-1', name: 'Fletcher', email: 'f@example.test', role: 'admin', accessible_locs: null, person: null };

  it('"View as GM" (scoped to a store with a pending request from someone else) sees a read-only Settings tab with the real policy content', async () => {
    meRef.current = realAdmin;
    policiesRef.current = { vacationSelfServiceLocked: true, vacationLockedMessage: 'See your GM for vacation changes.', carryoverRule: 'use_it_or_lose_it' };
    blackoutsRef.current = [{ id: 'bo1', loc: null, startDate: '2026-12-24', endDate: '2026-12-26', reason: 'Christmas', overridePersonIds: [] }];
    requestsRef.current = [{ id: 'r1', personId: 'crew-1', loc: '0003708', bucket: 'vacation', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-16', createdAt: '2026-12-01' }];

    const { container } = await mount(h(TimeOffPanel, { viewAsRole: 'gm', viewAsScope: '3708' }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    const tabBtns = () => [...container.querySelectorAll('button')];
    const settingsTab = tabBtns().find(b => b.textContent === 'Settings');
    expect(settingsTab).toBeTruthy();

    await act(async () => { settingsTab.click(); });

    expect(container.textContent).toContain('Read-only');
    expect(container.textContent).toContain('See your GM for vacation changes.');

    const blackoutsSubTab = tabBtns().find(b => b.textContent === 'Blackout Dates');
    expect(blackoutsSubTab).toBeTruthy();
    await act(async () => { blackoutsSubTab.click(); });
    expect(container.textContent).toContain('Christmas');

    // The two admin-only sub-sections never render as tab labels for this viewer.
    expect(tabBtns().some(b => b.textContent === 'Time Off Admins')).toBe(false);
    expect(tabBtns().some(b => b.textContent === 'Teams')).toBe(false);
    // No editable surface anywhere on the settings screen for this viewer.
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
  });

  // Owner, 2026-12-20: "gate its visibility to approver level roles". A GM (an approver-level role) now has the
  // Approvals tab, its read-only Settings, and the approver guide even with nothing pending. A crew-level role
  // (SM/AM/DM) with nothing pending still gets neither.
  it('"View as GM" with nothing pending in scope still sees Approvals and its read-only Settings (approver-level role)', async () => {
    meRef.current = realAdmin;
    policiesRef.current = { vacationSelfServiceLocked: false };
    blackoutsRef.current = [];
    requestsRef.current = [{ id: 'r1', personId: 'admin-1', loc: '0003708', bucket: 'vacation', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-16', createdAt: '2026-12-01' }];

    const { container } = await mount(h(TimeOffPanel, { viewAsRole: 'gm', viewAsScope: '3708' }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    const tabBtns = () => [...container.querySelectorAll('button')];
    expect(tabBtns().some(b => b.textContent === 'Approvals')).toBe(true);
    expect(tabBtns().some(b => b.textContent === 'Settings')).toBe(true);
  });

  it('"View as SM/AM/DM" with nothing pending in scope sees no Settings tab (and no Approvals tab) at all', async () => {
    meRef.current = realAdmin;
    policiesRef.current = { vacationSelfServiceLocked: false };
    blackoutsRef.current = [];
    // Only request on file belongs to the simulated viewer's own id -- excluded by the same
    // self-exclusion rule iOversee already uses (`r.personId !== meView?.id`).
    requestsRef.current = [{ id: 'r1', personId: 'admin-1', loc: '0003708', bucket: 'vacation', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-16', createdAt: '2026-12-01' }];

    const { container } = await mount(h(TimeOffPanel, { viewAsRole: 'sm_am_dm', viewAsScope: '3708' }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    const tabBtns = () => [...container.querySelectorAll('button')];
    expect(tabBtns().some(b => b.textContent === 'Settings')).toBe(false);
    expect(tabBtns().some(b => b.textContent === 'Approvals')).toBe(false);
    expect(tabBtns().some(b => b.textContent === 'My Time Off')).toBe(true);
  });

  it('sanity check: the real admin\'s own (non-simulated) Settings view is unchanged -- all four sections, fully editable', async () => {
    meRef.current = realAdmin;
    policiesRef.current = { vacationSelfServiceLocked: false };
    blackoutsRef.current = [];
    requestsRef.current = [];

    const { container } = await mount(h(TimeOffPanel, {}));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    const tabBtns = () => [...container.querySelectorAll('button')];
    const settingsTab = tabBtns().find(b => b.textContent === 'Settings');
    expect(settingsTab).toBeTruthy();
    await act(async () => { settingsTab.click(); });

    expect(tabBtns().some(b => b.textContent === 'Time Off Admins')).toBe(true);
    expect(tabBtns().some(b => b.textContent === 'Teams')).toBe(true);
    expect(container.textContent).not.toContain('Read-only');
  });
});
