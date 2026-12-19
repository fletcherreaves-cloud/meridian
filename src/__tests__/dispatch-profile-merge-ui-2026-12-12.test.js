// @vitest-environment happy-dom
// @ts-nocheck
// ── Profile merge UI -- owner ask, 2026-12-12 ────────────────────────────────────────────────────
// Renders the REAL call site (AdminUsersTab, src/views/time-off.js), not just the engine in
// isolation -- CLAUDE.md's own "would this verification still pass if the change were reverted"
// standing rule: a test that only imports src/engine/profile-dedup.js can't tell "detector built"
// from "detector built but never wired into the UI that's supposed to surface it."
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const mergeProfiles = vi.fn().mockResolvedValue({ error: null, result: { reassigned_counts: { 'time_off_requests.person_id': 2 } } });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) }, from: () => ({ select: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) },
  mergeProfiles: (...a) => mergeProfiles(...a),
  stagePendingInvite: vi.fn().mockResolvedValue({ ok: true }),
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffRequests: vi.fn().mockResolvedValue([]),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  cancelTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  awardTimeOff: vi.fn().mockResolvedValue({ error: null }),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0),
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffBlackoutDates: vi.fn().mockResolvedValue([]),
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
  saveTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBlackoutDate: vi.fn().mockResolvedValue({ error: null }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: false }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  loadOrgEmailDirectory: vi.fn().mockResolvedValue([]),
  saveOrgEmailDirectory: vi.fn().mockResolvedValue({ saved: true, count: 0 }),
  saveOrgEmailDirectoryEntry: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffIdentityLinks: vi.fn().mockResolvedValue([]),
  linkTimeOffIdentity: vi.fn().mockResolvedValue({ error: null }),
  undoTimeOffIdentityLink: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  loadTimeOffBenefitTiers: vi.fn().mockResolvedValue([]),
  saveTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  deleteTimeOffBenefitTier: vi.fn().mockResolvedValue({ error: null }),
  saveFeatureRequest: vi.fn().mockResolvedValue({ error: null }),
  hasTimeOffPin: vi.fn().mockResolvedValue(false),
  setTimeOffPin: vi.fn().mockResolvedValue({ error: null }),
  verifyTimeOffPin: vi.fn().mockResolvedValue({ ok: true }),
  adminForceRelogin: vi.fn().mockResolvedValue({ error: null }),
}));

import { AdminUsersTab } from '../views/time-off.js';

const h = React.createElement;

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

const roster = [
  { key: 'p1', personId: 'p1', name: 'Jon Smith', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p2', personId: 'p2', name: 'John Smith', role: 'manager', loc: '3708', provenance: 'both' },
];
// Exact-shape profiles rows (loadTimeOffEligibleProfiles()'s own select columns) -- a close-but-
// not-identical misspelling, same store, the exact "bound to happen" scenario from the dispatch.
const dupeProfiles = [
  { id: 'p1', name: 'Jon Smith', email: 'jon@a.com', role: 'gm', accessible_locs: ['0003708'] },
  { id: 'p2', name: 'John Smith', email: 'jsmith@b.com', role: 'manager', accessible_locs: ['0003708'] },
];

const baseProps = {
  roster, balances: [], admins: [], onChanged: vi.fn(), onGoToSync: () => {},
  statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
  profiles: dupeProfiles,
};

beforeEach(() => {
  mergeProfiles.mockClear();
  mergeProfiles.mockResolvedValue({ error: null, result: { reassigned_counts: { 'time_off_requests.person_id': 2 } } });
});

describe('Merge Duplicate Profiles -- gated to admin/owner only', () => {
  it('renders NO merge button and NO duplicate banner for a non-admin/owner viewer (e.g. a Time Off Admin grant alone)', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'gm' } }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Merge Duplicate Profiles'))).toBe(false);
    expect(container.textContent).not.toContain('Possible duplicate accounts');
  });

  it('renders the button and the duplicate-count banner for an admin, with the real candidate pair detected from the real profiles prop', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'admin' } }));
    const mergeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Merge Duplicate Profiles'));
    expect(mergeBtn).toBeTruthy();
    expect(container.textContent).toContain('Possible duplicate accounts');
    expect(container.textContent).toContain('1 pair');
  });

  it('Apply Auto Grants and Merge Duplicate Profiles sit under the Users "More" menu, not on the main toolbar (owner ask 2026-12-19)', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'admin' } }));
    const more = container.querySelector('details[data-users-more]');
    expect(more).toBeTruthy();
    expect(more.querySelector('summary').textContent).toContain('More');
    const inMenu = [...more.querySelectorAll('button')].map(b => b.textContent);
    expect(inMenu.some(t => t.includes('Apply Auto Grants'))).toBe(true);
    expect(inMenu.some(t => t.includes('Merge Duplicate Profiles'))).toBe(true);
    const outside = [...container.querySelectorAll('button')].filter(b => !more.contains(b)).map(b => b.textContent);
    expect(outside.some(t => t.includes('Apply Auto Grants') || t.includes('Merge Duplicate Profiles'))).toBe(false);
  });

  it('owner (not just admin) also sees it', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'owner' } }));
    expect([...container.querySelectorAll('button')].some(b => b.textContent.includes('Merge Duplicate Profiles'))).toBe(true);
  });

  it('opening the modal shows the detected pair with its reason, and clicking "Keep this one" calls mergeProfiles with the right duplicate/canonical ids', async () => {
    window.confirm = vi.fn().mockReturnValue(true);
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'admin' } }));
    const mergeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Merge Duplicate Profiles'));
    await act(async () => { mergeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).toContain('Merge Duplicate Profiles');
    expect(container.textContent).toContain('Fuzzy name match');

    const keepButtons = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Keep this one');
    expect(keepButtons.length).toBe(2); // one per side of the pair

    await act(async () => { keepButtons[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(window.confirm).toHaveBeenCalled();
    expect(mergeProfiles).toHaveBeenCalledTimes(1);
    const arg = mergeProfiles.mock.calls[0][0];
    expect([arg.duplicateId, arg.canonicalId].sort()).toEqual(['p1', 'p2']);
    expect(arg.duplicateId).not.toBe(arg.canonicalId);
  });

  it('declining the window.confirm never calls mergeProfiles', async () => {
    window.confirm = vi.fn().mockReturnValue(false);
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, me: { id: 'me1', role: 'admin' } }));
    const mergeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Merge Duplicate Profiles'));
    await act(async () => { mergeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const keepButtons = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Keep this one');
    await act(async () => { keepButtons[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(mergeProfiles).not.toHaveBeenCalled();
  });

  it('the manual-override picker lets an admin force-merge two profiles with NO detected pair between them', async () => {
    window.confirm = vi.fn().mockReturnValue(true);
    const unrelatedProfiles = [
      { id: 'q1', name: 'Marcus Webb', email: 'm@a.com', role: 'gm', accessible_locs: ['0003708'] },
      { id: 'q2', name: 'Priya Natarajan', email: 'p@a.com', role: 'manager', accessible_locs: ['0005183'] },
    ];
    const { container } = await mount(h(AdminUsersTab, {
      ...baseProps, profiles: unrelatedProfiles, me: { id: 'me1', role: 'admin' },
    }));
    const mergeBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Merge Duplicate Profiles'));
    await act(async () => { mergeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('None detected right now');
    expect(container.textContent).toContain('Or merge two people you pick');

    const inputs = [...container.querySelectorAll('input[type="text"]')].filter(i => i.placeholder === 'Search by name…');
    const [searchA, searchB] = inputs.slice(-2); // the two manual-picker search boxes

    const setNativeValue = (el, value) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => { setNativeValue(searchA, 'Marcus'); });
    const marcusOpt = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Marcus Webb'));
    await act(async () => { marcusOpt.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    await act(async () => { setNativeValue(searchB, 'Priya'); });
    const priyaOpt = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Priya Natarajan'));
    await act(async () => { priyaOpt.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    const mergeTheseTwo = [...container.querySelectorAll('button')].find(b => b.textContent === 'Merge these two');
    expect(mergeTheseTwo.disabled).toBe(false);
    await act(async () => { mergeTheseTwo.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(mergeProfiles).toHaveBeenCalledWith({ duplicateId: 'q1', canonicalId: 'q2' });
  });
});
