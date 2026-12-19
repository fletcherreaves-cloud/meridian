// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: backlog bl-20 (2026-12-07) -- AdminUsersTab renders each user's last-login date next
// to the existing Active/"No login yet" status pill, from a {profileId: isoStringOrNull}
// `lastLogins` prop (TimeOffPanel fetches this via loadTimeOffLastLogins -- see
// dispatch-timeoff-last-login-client-2026-12-07.test.js for that half). Purely additive: this
// mounts the real AdminUsersTab with the same mock/baseProps shape
// time-off-tiers-direct-reports.test.js already established for this component.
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
const roster = [
  { key: 'gm', personId: 'p-gm', personKey: 'geid-gm', name: 'Gina GM', role: 'gm', loc: '3708' },
  { key: 'sm', personId: 'p-sm', personKey: 'geid-sm', name: 'Sam Swing', role: 'sm_am_dm', loc: '3708' },
  { key: 'dm', personId: null, personKey: 'geid-dm', name: 'Dee Dept', role: null, loc: '3708' },
];

describe('AdminUsersTab -- bl-20 last-login column', () => {
  const lastLogins = { 'p-gm': '2026-12-05T14:23:11.000Z' }; // p-sm deliberately absent -> 'Never'

  it('shows a formatted last-login date for a user present in the map', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, lastLogins }));
    const row = container.querySelector('[data-roster-row="gm"]');
    expect(row.textContent).toContain('Last login: Dec 5, 2026');
    // Time of day too (owner, 2026-12-19), in the viewer's own time zone.
    expect(row.textContent).toMatch(/Last login: Dec \d{1,2}, 2026, \d{1,2}:\d{2}\s?(AM|PM)/);
  });

  it('falls back to "Never" for a logged-in user missing from the map', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, lastLogins }));
    const row = container.querySelector('[data-roster-row="sm"]');
    expect(row.textContent).toContain('Last login: Never');
  });

  // 2026-12-19: the Users list shows accounts plus staged invites only. A LifeLenz-only person
  // (no account, not staged) is no longer listed; a staged invite shows "Staged" and no last login.
  it('shows no last-login line at all for a staged invite, and leaves out a LifeLenz-only person', async () => {
    const pendingInvites = [{ email: 'dee@x.com', role: 'sm_am_dm', stagedName: 'Dee Dept', stagedLoc: '3708', consumedAt: null }];
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, lastLogins, pendingInvites }));
    expect(container.querySelector('[data-roster-row="dm"]')).toBeNull();
    const row = container.querySelector('[data-roster-row="invite:dee@x.com"]');
    expect(row.textContent).toContain('Staged');
    expect(row.textContent).toContain('Not invited yet');
    expect(row.textContent).not.toContain('Last login');
  });

  it('defaults lastLogins to {} and still renders ("Never" for everyone) when the prop is omitted', async () => {
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster }));
    const row = container.querySelector('[data-roster-row="gm"]');
    expect(row.textContent).toContain('Last login: Never');
  });
});
