// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-19 (owner: clicking a name in the Users list opened a card with no editing). The card now edits a staged
// invite's name, home store and staged allotments, and an account's current-year balances.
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
    updatePendingInviteStaging: ok(),
  };
});

import { PersonDrilldownModal, defaultEligibilityYear } from '../views/time-off.js';
import * as sb from '../lib/supabase.js';

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const base = { me: { id: 'me' }, isAdmin: true, balances: [], requests: [], accountStatus: [], statusChanges: null, staffAssignments: [], policies: {}, onClose: () => {}, onDecide: async () => {} };
const setVal = (el, v) => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };

describe('Person card editing', () => {
  const staged = { key: 'invite:dee@x.com', staged: true, personId: null, email: 'dee@x.com', name: 'Dee Dept', role: 'sm_am_dm', loc: '3708',
    stagedGrant: { year: 2027, vacation: 5, pto: 3, holiday: 0 } };

  it('a staged invite gets name, home store (with Office) and allotment fields, and Save writes them', async () => {
    const onPersonSaved = vi.fn();
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: staged, onPersonSaved }));
    const ed = container.querySelector('[data-person-editor]');
    expect(ed.textContent).toContain('2027 allotment');
    const home = ed.querySelector('select[aria-label="Home store"]');
    expect([...home.options].map(o => o.textContent)).toContain('Office');
    await act(async () => { setVal(home, '99999'); setVal(ed.querySelector('input[aria-label="vacation"]'), '10'); });
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.updatePendingInviteStaging).toHaveBeenCalledWith('dee@x.com', expect.objectContaining({ stagedLoc: '99999', vacation: '10', pto: '3', grantYear: 2027, name: 'Dee Dept' }));
    expect(onPersonSaved).toHaveBeenCalled();
  });

  it('job title is editable on a staged invite; a GM code makes them a GM and shows the benefit guide (owner 2026-12-19)', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: { ...staged, jobTitleCode: '10001' }, onPersonSaved: vi.fn() }));
    const ed = container.querySelector('[data-person-editor]');
    const jt = ed.querySelector('select[aria-label="Job title"]');
    expect(jt.value).toBe('10001');
    await act(async () => { setVal(jt, '00641'); });
    expect(ed.querySelector('[data-job-guide]').textContent).toContain('5 PTO · 3 holidays');
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.updatePendingInviteStaging).toHaveBeenLastCalledWith('dee@x.com', expect.objectContaining({ jobCode: '00641', role: 'gm' }));
  });

  it('an unchanged job title is not rewritten, and an office role keeps its role', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: { ...staged, jobTitleCode: '10001' }, onPersonSaved: vi.fn() }));
    const ed = container.querySelector('[data-person-editor]');
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    const args = sb.updatePendingInviteStaging.mock.calls.at(-1)[1];
    expect(args).not.toHaveProperty('jobCode');
    const { roleForStagedJobCode } = await import('../engine/time-off.js');
    expect(roleForStagedJobCode('00641', 'office_staff')).toBe('office_staff');
    expect(roleForStagedJobCode('10001', 'gm')).toBe('sm_am_dm');
  });

  it('an account edits this year\'s balances through saveTimeOffBalance', async () => {
    const year = defaultEligibilityYear();
    const person = { key: 'gm', personId: 'p-gm', name: 'Gina GM', role: 'gm', loc: '3708' };
    const balances = [{ personId: 'p-gm', bucket: 'vacation', year, grantedDays: 10, usedDays: 0 }];
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person, balances }));
    const ed = container.querySelector('[data-person-editor]');
    expect(ed.querySelector('input[aria-label="vacation"]').value).toBe('10');
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.saveTimeOffBalance).toHaveBeenCalledWith(expect.objectContaining({ personId: 'p-gm', bucket: 'vacation', year, grantedDays: 10 }));
  });

  it('non-admins see no editor', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, isAdmin: false, person: staged }));
    expect(container.querySelector('[data-person-editor]')).toBeNull();
  });
});

import { AdminUsersTab } from '../views/time-off.js';
describe('Users panel Office / Above Store pill', () => {
  it('filters to Office and above-store people only', async () => {
    const props = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      roster: [{ key: 'gm', personId: 'p-gm', name: 'Gina GM', role: 'gm', loc: '3708' }],
      pendingInvites: [{ email: 'own@x.com', role: 'owner', stagedName: 'Olive Owner', stagedLoc: '99999', consumedAt: null }] };
    const { container } = await mount(h(AdminUsersTab, props));
    const pill = [...container.querySelectorAll('button')].find(b => b.textContent === 'Office / Above Store');
    await act(async () => { pill.click(); });
    expect(container.textContent).toContain('Olive Owner');
    expect(container.textContent).not.toContain('Gina GM');
    expect(container.querySelector('[data-roster-row="invite:own@x.com"]').textContent).toContain('Office');
  });
});

describe('Users panel GM pill (owner ask 2026-12-19: "need sort button for gm as well")', () => {
  it('staged GMs, who have no account yet, bring up a GM pill that filters to them', async () => {
    const props = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
      roster: [{ key: 'crew', personId: null, name: 'Cara Crew', role: null, loc: '3708' }],
      pendingInvites: [
        { email: 'gm@x.com', role: 'gm', stagedName: 'Gus GM', stagedLoc: '3708', consumedAt: null },
        { email: 'dm@x.com', role: 'sm_am_dm', stagedName: 'Dee DM', stagedLoc: '3708', consumedAt: null },
      ] };
    const { container } = await mount(h(AdminUsersTab, props));
    const pill = [...container.querySelectorAll('button')].find(b => /^GM\b/.test(b.textContent));
    expect(pill).toBeTruthy();
    await act(async () => { pill.click(); });
    expect(container.textContent).toContain('Gus GM');
    expect(container.textContent).not.toContain('Dee DM');
  });
});

describe('Users panel sending staged invites', () => {
  const props = { balances: [], admins: [], onChanged: vi.fn(), onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    roster: [{ key: 'gm', personId: 'p-gm', name: 'Gina GM', role: 'gm', loc: '3708' }],
    pendingInvites: [
      { email: 'a@x.com', role: 'sm_am_dm', stagedName: 'Ann A', stagedLoc: '3708', accessType: 'timeoff_only', consumedAt: null },
      { email: 'b@x.com', role: 'sm_am_dm', stagedName: 'Bob B', stagedLoc: '5183', accessType: 'timeoff_only', consumedAt: null, invitedAt: '2026-12-19T00:00:00Z' },
    ] };
  it('staged rows offer Send invite (or Resend invite once emailed), and the wave bar counts only the not-yet-emailed', async () => {
    const { container } = await mount(h(AdminUsersTab, props));
    const a = container.querySelector('[data-roster-row="invite:a@x.com"]');
    const b = container.querySelector('[data-roster-row="invite:b@x.com"]');
    expect([...a.querySelectorAll('button')].some(x => x.textContent === 'Send invite')).toBe(true);
    expect([...b.querySelectorAll('button')].some(x => x.textContent === 'Resend invite')).toBe(true);
    const bar = container.querySelector('[data-invite-wave]');
    expect(bar.textContent).toContain('Send invites (1)');
    await act(async () => { [...bar.querySelectorAll('button')].find(x => x.textContent === 'Send invites (1)').click(); });
    expect(bar.textContent).toContain('Email a sign-in link to 1 person?');
    expect(bar.textContent).toContain('Yes, send 1');
  });
});

describe('Users panel: supervisors and office people by state (owner 2026-12-19)', () => {
  const props = { balances: [], admins: [{ personId: 'p-as', superAdmin: false }], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {},
    roster: [{ key: 'profile:p-as', personId: 'p-as', name: 'Ann Supervisor', role: 'area_supervisor', loc: null, accessibleLocs: ['3708', '24471', '43380'] }],
    pendingInvites: [
      { email: 'sup2@x.com', role: 'area_supervisor', stagedName: 'Sam Supervisor', stagedLoc: '99999', accessibleLocs: ['5183', '5985'], consumedAt: null },
      { email: 'off@x.com', role: 'office_staff', stagedName: 'Oli Office', stagedLoc: '99999', accessibleLocs: null, consumedAt: null },
    ] };
  it('an account supervisor with several stores (and a Time Off admin grant) is listed under the AS pill', async () => {
    const { container } = await mount(h(AdminUsersTab, props));
    const pill = [...container.querySelectorAll('button')].find(b => /^AS\b/.test(b.textContent));
    await act(async () => { pill.click(); });
    expect(container.textContent).toContain('Ann Supervisor');
    expect(container.textContent).toContain('Sam Supervisor');
  });
});
