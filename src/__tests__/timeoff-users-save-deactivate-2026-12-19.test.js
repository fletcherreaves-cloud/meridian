// @vitest-environment happy-dom
// @ts-nocheck
// Owner asks 2026-12-19: Adjust saves "not saving on her screen" (Users must show next year's
// balances and confirm a save), "add the ability to delete user ... when someone quits"
// (deactivate, moved to a Deactivated section), and "remove demo button".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const adminForceRelogin = vi.fn().mockResolvedValue({ error: null });
const hasTimeOffPin = vi.fn().mockResolvedValue(false);
const setTimeOffPin = vi.fn().mockResolvedValue({ error: null });
const verifyTimeOffPin = vi.fn().mockResolvedValue({ ok: false, locked: false, noPin: false });

const saveTimeOffBalance = vi.fn().mockResolvedValue({ error: null });
const setTimeOffPersonActive = vi.fn().mockResolvedValue({ error: null });
const deletePendingInvites = vi.fn().mockResolvedValue({ error: null });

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
  setTimeOffPersonActive: (...a) => setTimeOffPersonActive(...a),
  deletePendingInvites: (...a) => deletePendingInvites(...a),
}));



import { AdminUsersTab, AdminReportsTab, defaultEligibilityYear, timeOffCurrentYear } from '../views/time-off.js';

const h = React.createElement;
const Y = defaultEligibilityYear();
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}
const bal = (personId, bucket, grantedDays, year = Y) => ({ personId, loc: '3708', bucket, year, grantedDays, carriedInDays: 0, usedDays: 0, adjustedDays: 0, grantSource: 'manual' });
const roster = [
  { key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p2', personId: 'p2', name: 'Blair Stone', role: 'gm', loc: '3708', provenance: 'both' },
];
const props = (extra = {}) => ({ roster, balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {},
  statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {}, me: { id: 'me1', role: 'admin' }, ...extra });
const btnText = (c, t) => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === t);
const click = async el => { await act(async () => { el.click(); }); };

beforeEach(() => { saveTimeOffBalance.mockClear(); setTimeOffPersonActive.mockClear(); deletePendingInvites.mockClear(); });

describe('Users shows a saved adjustment', () => {
  it('the Time Off panel hands Users and the person card both years of balances', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/views/time-off.js'), 'utf8');
    expect(src).toMatch(/h\(AdminUsersTab, \{[^}]*balances: balancesBothYears/);
    expect(src).toMatch(/isAdmin: effectiveAdmin, balances: balancesBothYears/);
    expect(src).toMatch(/balancesBothYears = useMemo\(\(\) => \[\.\.\.balances, \.\.\.nextYearBalances\]/);
  });

  it('shows "Saved" on the row after Adjust saves', async () => {
    const { container } = await mount(h(AdminUsersTab, props({ balances: [bal('p1', 'vacation', 10), bal('p1', 'pto', 5)] })));
    await click([...container.querySelectorAll('button')].find(b => b.textContent === 'Adjust'));
    await click(btnText(container, 'Save'));
    const flash = container.querySelector('[data-saved-flash]');
    expect(flash).toBeTruthy();
    expect(flash.textContent).toContain(`Saved ${Y}`);
  });
});

describe('Deactivate', () => {
  it('confirming Deactivate calls the one-step deactivate with the reason', async () => {
    const { container } = await mount(h(AdminUsersTab, props()));
    await click(container.querySelector('[data-remove="p1"]'));
    const input = container.querySelector('[data-remove-confirm="p1"] input');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Quit 12/19'); input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container.querySelector('[data-remove-go="p1"]'));
    expect(setTimeOffPersonActive).toHaveBeenCalledWith({ personId: 'p1', active: false, reason: 'Quit 12/19' });
  });

  it('nobody gets a Deactivate button on their own row', async () => {
    const { container } = await mount(h(AdminUsersTab, props({ me: { id: 'p1', role: 'admin' } })));
    expect(container.querySelector('[data-remove="p1"]')).toBeNull();
    expect(container.querySelector('[data-remove="p2"]')).toBeTruthy();
  });

  it('a deactivated person leaves the main list and shows under a collapsed Deactivated section with Reactivate', async () => {
    const accountStatus = [{ personId: 'p2', status: 'deactivated', reason: 'Quit', changedAt: '2026-12-19T20:00:00Z' }];
    const { container } = await mount(h(AdminUsersTab, props({ accountStatus })));
    expect(container.querySelector('[data-remove="p2"]')).toBeNull();
    const section = container.querySelector('[data-deactivated-section]');
    expect(section.textContent).toContain('Deactivated · 1');
    expect(container.querySelector('[data-deactivated-row="p2"]')).toBeNull();
    await click(container.querySelector('[data-deactivated-toggle]'));
    expect(container.querySelector('[data-deactivated-row="p2"]').textContent).toContain('Blair Stone');
    await click(container.querySelector('[data-reactivate="p2"]'));
    expect(setTimeOffPersonActive).toHaveBeenCalledWith({ personId: 'p2', active: true, reason: 'Reactivated' });
  });

  it('a staged invite gets Remove invite, which deletes the invite', async () => {
    const pendingInvites = [{ email: 'casey@acme-mail.org', role: 'gm', accessType: 'timeoff_only', stagedLoc: '3708', stagedName: 'Casey Lane' }];
    const { container } = await mount(h(AdminUsersTab, props({ pendingInvites })));
    const btn = [...container.querySelectorAll('[data-remove]')].find(b => b.textContent === 'Remove invite');
    expect(btn).toBeTruthy();
    await click(btn);
    await click([...container.querySelectorAll('[data-remove-go]')][0]);
    expect(deletePendingInvites).toHaveBeenCalledWith(['casey@acme-mail.org']);
  });
});

describe('Demo button', () => {
  it('is gone from the Time Off header', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/views/time-off.js'), 'utf8');
    expect(src).not.toContain("'Demo Data — tap to exit' : 'Demo Data'");
  });
});

describe('App version in the Time Off header', () => {
  it('shows the current version from the changelog', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/views/time-off.js'), 'utf8');
    expect(src).toContain("'data-timeoff-version': true");
    expect(src).toContain('`v${window.__MERIDIAN_VERSION__}`');
  });
});

describe('Reports year selector', () => {
  it('Balances Report shows the selected year', async () => {
    const Y0 = timeOffCurrentYear();
    const roster2 = [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }];
    const balances = [bal('p1', 'vacation', 10, Y0)];
    const nextYearBalances = [bal('p1', 'vacation', 25, Y0 + 1)];
    const { container } = await mount(h(AdminReportsTab, { balances, nextYearBalances, policies: { carryoverRule: 'use_it_or_lose_it' }, roster: roster2, me: { id: 'me1', role: 'admin' } }));
    const sel = container.querySelector('[data-report-year]');
    expect(sel).toBeTruthy();
    expect(Number(sel.value)).toBe(Y0);
    expect(container.textContent).toContain(`FY${Y0}`);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, String(Y0 + 1)); sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain(`FY${Y0 + 1}`);
    expect(container.textContent).toContain('25');
  });
});

describe('Reports include office and above-store balances', () => {
  it('Organization scope counts a balance filed under the office location', async () => {
    const Y0 = timeOffCurrentYear();
    const roster2 = [{ key: 'o1', personId: 'o1', name: 'Olive Office', role: 'office_staff', loc: null }];
    const balances = [{ personId: 'o1', loc: '99999', bucket: 'vacation', year: Y0, grantedDays: 15, carriedInDays: 0, usedDays: 0, adjustedDays: 0, grantSource: 'manual' }];
    const { container } = await mount(h(AdminReportsTab, { balances, nextYearBalances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster: roster2, me: { id: 'me1', role: 'admin' } }));
    expect(container.textContent).toContain('1 person');
    expect(container.textContent).toContain('Days granted15.0');
    expect(container.textContent).toContain('Office0%');
  });
});
