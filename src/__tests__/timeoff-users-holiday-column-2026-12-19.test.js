// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask 2026-12-19: "under Users, i need a column to assign holidays". AdminUsersTab gets a
// Holiday column next to Vacation/PTO (display + sort) and a Holiday field in the same Adjust form.
// A blank Holiday field never creates a holiday balance; a filled one (or an existing one) saves.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const adminForceRelogin = vi.fn().mockResolvedValue({ error: null });
const hasTimeOffPin = vi.fn().mockResolvedValue(false);
const setTimeOffPin = vi.fn().mockResolvedValue({ error: null });
const verifyTimeOffPin = vi.fn().mockResolvedValue({ ok: false, locked: false, noPin: false });

const saveTimeOffBalance = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  supabase: { auth: {}, from: vi.fn() },
  adminForceRelogin: (...a) => adminForceRelogin(...a),
  hasTimeOffPin: (...a) => hasTimeOffPin(...a),
  setTimeOffPin: (...a) => setTimeOffPin(...a),
  verifyTimeOffPin: (...a) => verifyTimeOffPin(...a),
  // AdminUsersTab's own module-level imports need these resolved too, even unused by name here.
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null),
  saveTimeOffPolicies: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffAdmins: vi.fn().mockResolvedValue([]),
  grantTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  revokeTimeOffAdmin: vi.fn().mockResolvedValue({ error: null }),
  loadTimeOffBalances: vi.fn().mockResolvedValue([]),
  saveTimeOffBalance: (...a) => saveTimeOffBalance(...a),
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
  savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadLifelenzHireDates: vi.fn().mockResolvedValue([]),
  loadProfileRosterDates: vi.fn().mockResolvedValue([]),
  applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: vi.fn().mockResolvedValue([]),
  proposeBalanceChange: vi.fn().mockResolvedValue({ error: null }),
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
  saveFeatureRequest: vi.fn().mockResolvedValue({ error: null }),
  stagePendingInvite: vi.fn().mockResolvedValue({ ok: true }),
}));


import { AdminUsersTab, defaultEligibilityYear } from '../views/time-off.js';

const h = React.createElement;
const Y = defaultEligibilityYear(); // the Users list shows the grant year being set up
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}
const bal = (personId, bucket, grantedDays) => ({ personId, loc: '3708', bucket, year: Y, grantedDays, carriedInDays: 0, usedDays: 0, adjustedDays: 0, grantSource: 'manual' });
const roster = [
  { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p2', personId: 'p2', name: 'Blair Stone', role: 'gm', loc: '3708', provenance: 'both' },
];
const props = (balances) => ({ roster, balances, admins: [], onChanged: () => {}, onGoToSync: () => {},
  statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {}, me: { id: 'me1', role: 'admin' } });

beforeEach(() => { saveTimeOffBalance.mockClear(); window.confirm = vi.fn().mockReturnValue(true); });

describe('AdminUsersTab Holiday column', () => {
  it('shows a sortable Holiday header and each person\'s holiday balance', async () => {
    const { container } = await mount(h(AdminUsersTab, props([bal('p1', 'vacation', 10), bal('p1', 'holiday', 6)])));
    const headers = [...container.querySelectorAll('button')].map(b => b.textContent.trim().replace(/ \d{4}$/, ''));
    expect(headers).toContain('Holiday');
    const cell = container.querySelector('[data-holiday-cell="p1"]');
    expect(cell).toBeTruthy();
    expect(cell.textContent).toMatch(/6/);
    expect(container.querySelector('[data-holiday-cell="p2"]').textContent).toContain('—');
  });

  it('Adjust saves the typed holiday days with vacation and PTO', async () => {
    const { container } = await mount(h(AdminUsersTab, props([])));
    const adjust = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Adjust');
    await act(async () => { adjust.click(); });
    const hol = container.querySelector('input[aria-label="Holiday days"]');
    expect(hol).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(hol, '7'); hol.dispatchEvent(new Event('input', { bubbles: true })); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => /^save$/i.test(b.textContent.trim()));
    await act(async () => { saveBtn.click(); });
    const buckets = saveTimeOffBalance.mock.calls.map(c => c[0].bucket);
    expect(buckets).toEqual(expect.arrayContaining(['vacation', 'pto', 'holiday']));
    expect(saveTimeOffBalance.mock.calls.find(c => c[0].bucket === 'holiday')[0].grantedDays).toBe(7);
  });

  it('a blank Holiday field never creates a holiday balance', async () => {
    const { container } = await mount(h(AdminUsersTab, props([])));
    const adjust = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Adjust');
    await act(async () => { adjust.click(); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => /^save$/i.test(b.textContent.trim()));
    await act(async () => { saveBtn.click(); });
    const buckets = saveTimeOffBalance.mock.calls.map(c => c[0].bucket);
    expect(buckets).toEqual(expect.arrayContaining(['vacation', 'pto']));
    expect(buckets).not.toContain('holiday');
  });
});
