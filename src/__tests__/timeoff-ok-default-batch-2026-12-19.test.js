// @vitest-environment happy-dom
// @ts-nocheck
// Time Off batch, 2026-12-19 (owner asks): edit a staged person's invite email; Time Off runs in
// Oklahoma only until a Settings switch turns Florida on; "Reports to" shows GM -> supervisor ->
// OM -> DO; "All stores" at invite time saves a real store list below admin/owner.
import { describe, it, expect, vi, afterEach } from 'vitest';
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
    changePendingInviteEmail: vi.fn().mockResolvedValue({ error: null, rulesMoved: 1 }),
  };
});

import { PersonDrilldownModal, timeOffLocs, setTimeOffEnabledStates, timeOffEnabledStates } from '../views/time-off.js';
import { reportingChainForStore } from '../engine/time-off.js';
import { allStoresAccessFor } from '../engine/accessible-locs.js';
import { INV_ORG_COORDS } from '../constants.js';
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
const staged = { key: 'invite:store31357@x.com', staged: true, personId: null, email: 'mcdonalds31357@acme-mail.org', name: 'Sample Person', role: 'sm_am_dm', loc: '3708',
  stagedGrant: { year: 2027, vacation: 5, pto: 2, holiday: 0 } };

afterEach(() => { setTimeOffEnabledStates(['OK']); vi.clearAllMocks(); });

describe('Invite email on a staged card', () => {
  it('a changed email moves the invite (and its waiting rules) first, then saves the rest against the new address', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: staged, onPersonSaved: vi.fn() }));
    const ed = container.querySelector('[data-person-editor]');
    const email = ed.querySelector('input[aria-label="Invite email"]');
    expect(email.value).toBe('mcdonalds31357@acme-mail.org');
    await act(async () => { setVal(email, 'Real.Person@acme-mail.org'); });
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.changePendingInviteEmail).toHaveBeenCalledWith('mcdonalds31357@acme-mail.org', 'real.person@acme-mail.org');
    expect(sb.updatePendingInviteStaging).toHaveBeenCalledWith('real.person@acme-mail.org', expect.any(Object));
  });

  it('refuses another junk address and saves nothing', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: staged, onPersonSaved: vi.fn() }));
    const ed = container.querySelector('[data-person-editor]');
    await act(async () => { setVal(ed.querySelector('input[aria-label="Invite email"]'), 'store4242@acme-mail.org'); });
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.changePendingInviteEmail).not.toHaveBeenCalled();
    expect(sb.updatePendingInviteStaging).not.toHaveBeenCalled();
    expect(ed.textContent).toMatch(/Could not save/);
  });

  it('an unchanged email saves without moving anything', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: { ...staged, email: 'ok@example.com' }, onPersonSaved: vi.fn() }));
    const ed = container.querySelector('[data-person-editor]');
    await act(async () => { [...ed.querySelectorAll('button')].find(b => b.textContent === 'Save').click(); });
    expect(sb.changePendingInviteEmail).not.toHaveBeenCalled();
    expect(sb.updatePendingInviteStaging).toHaveBeenCalledWith('ok@example.com', expect.any(Object));
  });
});

describe('Oklahoma only until Florida is switched on', () => {
  const stateOf = l => INV_ORG_COORDS[l]?.state;
  it('defaults to Oklahoma stores only; the switch brings Florida back', () => {
    expect(timeOffEnabledStates()).toEqual(['OK']);
    expect(timeOffLocs().length).toBeGreaterThan(10);
    expect(timeOffLocs().every(l => stateOf(l) === 'OK')).toBe(true);
    setTimeOffEnabledStates(['OK', 'FL']);
    expect(timeOffLocs().some(l => stateOf(l) === 'FL')).toBe(true);
    setTimeOffEnabledStates(null);
    expect(timeOffEnabledStates()).toEqual(['OK']);
  });

  it('the home-store list on a staged card offers no Florida store while Florida is off', async () => {
    const { container } = await mount(h(PersonDrilldownModal, { ...base, person: staged, onPersonSaved: vi.fn() }));
    const opts = [...container.querySelector('select[aria-label="Home store"]').options].map(o => o.value).filter(v => v && v !== '99999');
    expect(opts.length).toBeGreaterThan(10);
    expect(opts.every(v => stateOf(v) === 'OK')).toBe(true);
  });
});

describe('Reports to: GM, supervisor, OM, DO', () => {
  it('lists the store GM first, then each rung from the org maps; a person on two rungs shows at both', () => {
    const roster = [{ name: 'Gina Manager', role: 'gm', loc: '5985' }, { name: 'Crew Person', role: 'sm_am_dm', loc: '5985' }];
    const chain = reportingChainForStore('5985', roster, { excludeName: 'Crew Person' });
    expect(chain.map(c => c.role)).toEqual(['gm', 'area_supervisor', 'om', 'do']);
    expect(chain[0].person).toBe('Gina Manager');
    expect(chain[1].person).toBe(chain[2].person); // supervisor and OM of this store are the same person
  });
  it("a GM's own card starts at their supervisor; Office has no store chain", () => {
    const roster = [{ name: 'Gina Manager', role: 'gm', loc: '5985' }];
    expect(reportingChainForStore('5985', roster, { excludeName: 'gina manager' })[0].role).toBe('area_supervisor');
    expect(reportingChainForStore('99999', roster)).toEqual([]);
  });
  it('the card shows the GM in Reports to', async () => {
    const roster = [{ name: 'Gina Manager', role: 'gm', loc: '5985' }];
    const { container } = await mount(h(PersonDrilldownModal, { ...base, roster, person: { ...staged, loc: '5985' }, onPersonSaved: vi.fn() }));
    expect(container.textContent).toMatch(/Reports to: Gina Manager \(/);
  });
});

describe('"All stores" at invite time', () => {
  it('is NULL (every store) for admin and owner, an explicit store list for anyone else', () => {
    expect(allStoresAccessFor('admin', ['1', '2'])).toBeNull();
    expect(allStoresAccessFor('owner', ['1', '2'])).toBeNull();
    expect(allStoresAccessFor('gm', ['1', '2'])).toEqual(['1', '2']);
    expect(allStoresAccessFor('office_staff').length).toBeGreaterThan(10);
  });
});
