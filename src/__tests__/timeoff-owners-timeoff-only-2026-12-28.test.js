// @vitest-environment happy-dom
// @ts-nocheck
// 2026-12-28 (owner: the business owners get "Only Time Off"). The app never restricts the owner role, so they are set up as
// VP + Time Off only with the Position Tag Owner/Operator. That setup must be confined to Time Off, stay exempt from
// allotments, and stay off the weekly coverage email; and an owner-role Time Off only invite must be refused, not sent.
import { describe, it, expect, vi, beforeEach } from 'vitest';
const sendInviteLink = vi.fn(async () => ({ error: null }));
const markPendingInviteSent = vi.fn(async () => {});
vi.mock('../lib/invite-send.js', async (orig) => ({ ...(await orig()), sendInviteLink: (...a) => sendInviteLink(...a) }));
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), markPendingInviteSent: (...a) => markPendingInviteSent(...a), savePanelAccessOverridesBatch: async () => ({ error: null }), grantTimeOffAdmin: async () => ({ error: null }) }));
vi.mock('../lib/profile-tenant.js', async (orig) => ({ ...(await orig()), tenantNote: () => '' }));
const { sendStagedInvite, sendStagedInvites } = await import('../lib/staged-invite-send.js');
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminReportsTab, VIEW_ONLY_REPORT_SECTION_IDS, BALANCE_PROPOSALS_ENABLED } from '../views/time-off.js';
import { isViewOnlyOwner, isExemptOwner, computeAutoGrantEntitlement, autoGrantForRosterRow } from '../engine/time-off-grants.js';
import { receivesCoverageDigest, digestStoresFor } from '../engine/time-off-digest.js';
import { buildEligibleRoster } from '../engine/time-off.js';
import { canSeePanel, buildTimeOffOnlyOverrideRows, DEFAULT_ROLES } from '../engine/permissions.js';
import { PANELS } from '../app/panel-registry.js';

const roleTable = { vp: { label: 'VP', vacationSchedule: [{ afterYears: 1, weeks: 4 }], ptoDaysPerYear: 5, holidaysPerYear: 3 } };
const sb = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'p1' } }) }) }) }) };
beforeEach(() => { sendInviteLink.mockClear(); markPendingInviteSent.mockClear(); });

describe('owner set up as VP + Position Tag', () => {
  it('sees Time Off and nothing else, where the owner role sees everything', () => {
    const overrides = buildTimeOffOnlyOverrideRows('u1');
    const seen = roleId => PANELS.filter(p => canSeePanel(p, { roleId, userId: 'u1', roles: DEFAULT_ROLES, overrides })).map(p => p.id);
    expect(seen('vp')).toEqual(['time-off']);
    expect(seen('owner').length).toBe(PANELS.length);
  });
  it('is exempt from allotments; a real VP is not', () => {
    for (const positionTag of ['Owner', 'Operator', ' operator ']) {
      const g = computeAutoGrantEntitlement({ role: 'vp', roleTable, positionTag, fallback: { vacationDaysPerYear: 9 } });
      expect([g.reason, g.vacationDays, g.ptoDaysPerYear, g.holidaysPerYear]).toEqual(['exempt', 0, 0, 0]);
    }
    expect(computeAutoGrantEntitlement({ role: 'vp', roleTable }).vacationDays).toBe(20);
    expect(isExemptOwner({ role: 'do', positionTag: 'DO, OM' })).toBe(false);
    expect(isExemptOwner({ role: 'owner' })).toBe(true);
  });
  it('the title reaches the grant from a real account row and from a staged row', () => {
    const roster = buildEligibleRoster({ profiles: [{ id: 'u1', name: 'Olive Owner', email: 'o@example.com', role: 'vp', position_tag: 'Owner', accessible_locs: ['3708', '6972'] }], asOfDate: '2027-01-02' });
    const row = roster.find(r => r.personId === 'u1');
    expect(row.positionTag).toBe('Owner');
    expect(autoGrantForRosterRow(row, { roleTable, asOfYear: 2027 }).reason).toBe('exempt');
    expect(autoGrantForRosterRow({ role: 'vp', positionTag: 'Operator' }, { roleTable, asOfYear: 2027 }).reason).toBe('exempt');
  });
  it('gets no weekly coverage email by role; a real VP still does', () => {
    expect(receivesCoverageDigest('vp', 'Owner')).toBe(false);
    expect(receivesCoverageDigest('vp')).toBe(true);
    expect(digestStoresFor({ role: 'vp', position_tag: 'Operator', accessible_locs: ['3708'] })).toEqual([]);
    expect(digestStoresFor({ role: 'vp', accessible_locs: ['3708'] })).toEqual(['3708']);
  });
});

describe('Time Off only with a role that cannot be confined', () => {
  it('is refused before anything is sent or marked sent', async () => {
    for (const role of ['owner', 'admin']) {
      const r = await sendStagedInvite(sb, { email: 'o@example.com', role, accessType: 'timeoff_only' }, { pauseMs: 0 });
      expect(r.ok).toBe(false); expect(r.msg).toMatch(/^Not sent\./);
    }
    expect(sendInviteLink).not.toHaveBeenCalled(); expect(markPendingInviteSent).not.toHaveBeenCalled();
  });
  it('does not stop the rest of a wave, a VP owner, or a full-access owner', async () => {
    const out = await sendStagedInvites(sb, [{ email: 'a@example.com', role: 'owner', accessType: 'timeoff_only' }, { email: 'b@example.com', role: 'vp', accessType: 'timeoff_only' }, { email: 'c@example.com', role: 'owner', accessType: 'full' }], { pauseMs: 0 });
    expect([out.sent, out.failed]).toEqual([2, 1]);
  });
  it('every screen that sends a staged invite passes the role', async () => {
    const { readFileSync } = await import('node:fs');
    const calls = ['src/views/time-off.js', 'src/views/bulk-import.js'].flatMap(f => readFileSync(f, 'utf8').match(/sendStagedInvites?\(supabase, [^\n]*/g) || []);
    expect(calls.length).toBe(4);
    for (const c of calls) expect(c).toMatch(/\brole: /);
  });
});

describe('an owner on Time Off only looks and approves, and changes nothing', () => {
  it('only the VP + title setup is view only, and making them an admin lifts it', () => {
    expect(isViewOnlyOwner({ role: 'vp', positionTag: 'Owner' })).toBe(true);
    expect(isViewOnlyOwner({ role: 'vp', positionTag: 'Owner', isAdmin: true })).toBe(false);
    expect(isViewOnlyOwner({ role: 'vp' })).toBe(false);
    expect(isViewOnlyOwner({ role: 'do', positionTag: 'DO, OM' })).toBe(false);
  });
  it('gets no report that carries a change button or needs the admin-only log', () => {
    for (const id of ['eligibility', 'denials', 'sync', 'invites', 'audit', 'adminactions', 'responsetime']) expect(VIEW_ONLY_REPORT_SECTION_IDS.has(id)).toBe(false);
  });
  it('Reports opens with only those sections, a scope picker and no lock', async () => {
    const c = document.createElement('div'); document.body.appendChild(c); const root = createRoot(c);
    const base = { balances: [], policies: null, roster: [], me: { id: 'u1', role: 'vp', position_tag: 'Owner', accessible_locs: ['3708'] }, requests: [], onChanged: () => {} };
    await act(async () => { root.render(React.createElement(AdminReportsTab, { ...base, viewOnly: true })); });
    const text = c.textContent;
    for (const label of ['Snapshot', 'PTO Summary', 'Payroll Entry List', 'View only. Reports cover the stores you oversee']) expect(text).toContain(label);
    for (const label of ['Eligibility', 'Denied Requests', 'Sync Exceptions', 'Invite Status', 'Audit Log', 'Admin Actions']) expect(text).not.toContain(label);
    await act(async () => { root.unmount(); });
  });
  it('the panel wires it up, and nobody but an admin is offered a balance change', async () => {
    const src = (await import('node:fs')).readFileSync('src/views/time-off.js', 'utf8');
    expect(src).toMatch(/scopedReports: scopedReportsAccess \|\| viewOnlyOwner/);
    expect(src).toMatch(/iManageHierarchy: !viewOnlyOwner && /);
    expect(src).toMatch(/h\(AdminReportsTab, \{ viewOnly: viewOnlyOwner,/);
    expect(BALANCE_PROPOSALS_ENABLED).toBe(false);
  });
});
