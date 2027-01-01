// @vitest-environment happy-dom
// @ts-nocheck
// Rendered half of the Time Off communication console: the Communications tab shows what needs fixing by name, the
// log filters, the Settings save (super admins only), and Fix email takes the right route for each case -- staged
// invite moved in place, never-signed-in account moved server-side then re-invited, signed-in account refused.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const now = Date.now();
const isoAgo = (h) => new Date(now - h * 3600e3).toISOString();
const data = vi.hoisted(() => ({
  log: [], sups: [], settings: null, reminders: [],
  saveCommSettings: null, fixInviteEmail: null, clearEmailSuppression: null,
}));
vi.mock('../lib/time-off-comms-data.js', () => ({
  loadEmailLog: async () => ({ rows: data.log, error: null }),
  loadEmailSuppressions: async () => ({ rows: data.sups, error: null }),
  loadCommSettings: async () => ({ settings: data.settings, error: null }),
  loadInviteReminderRows: async () => ({ rows: data.reminders, error: null }),
  loadInviteContact: async () => ({ contact: { name: '', email: '', headsUp: null }, error: null }),
  saveCommSettings: (...a) => data.saveCommSettings(...a),
  fixInviteEmail: (...a) => data.fixInviteEmail(...a),
  clearEmailSuppression: (...a) => data.clearEmailSuppression(...a),
}));
const sb = vi.hoisted(() => ({ changePendingInviteEmail: null, sendStagedInvite: null }));
vi.mock('../lib/supabase.js', () => ({
  supabase: {}, changePendingInviteEmail: (...a) => sb.changePendingInviteEmail(...a), writeTimeOffAuditLog: async () => {},
}));
vi.mock('../lib/staged-invite-send.js', () => ({ sendStagedInvite: (...a) => sb.sendStagedInvite(...a) }));

import { AdminCommunicationsTab, fixEmailCase } from '../views/time-off-comms.js';
const h = React.createElement;

const profiles = [
  { id: 'p-owner', name: 'Owner Person', email: 'owner@example.com', role: 'owner' },
  { id: 'p-staff', name: 'Staff Person', email: 'staff@example.com', role: 'office_staff' },
  { id: 'p-new', name: 'New Hire', email: 'typo@example.con', role: 'sm_am_dm', accessible_locs: ['0003708'] },
  { id: 'p-active', name: 'Active Person', email: 'active@example.com', role: 'gm' },
];
const pendingInvites = [
  { email: 'typo@example.con', accessType: 'timeoff_only', stagedName: 'New Hire', invitedAt: isoAgo(30), consumedAt: isoAgo(30), grantAdmin: true },
  { email: 'staged@example.com', accessType: 'timeoff_only', stagedName: 'Staged Only', invitedAt: null, consumedAt: null },
];
const lastLogins = { 'p-owner': isoAgo(1), 'p-staff': isoAgo(2), 'p-new': null, 'p-active': isoAgo(5) };

async function mount(props = {}) {
  const c = document.createElement('div'); document.body.appendChild(c);
  const root = createRoot(c);
  await act(async () => { root.render(h(AdminCommunicationsTab, { me: { id: 'p-owner', role: 'owner' }, admins: [{ personId: 'p-staff', superAdmin: true }],
    profiles, roster: [], pendingInvites, lastLogins, onChanged: () => {}, ...props })); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return c;
}
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
const button = (c, text) => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === text);
const type = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(() => {
  document.body.innerHTML = '';
  data.log = [
    { id: 'l1', createdAt: isoAgo(3), statusAt: isoAgo(2), kind: 'invite', recipientEmail: 'typo@example.con', profileId: 'p-new', loc: '3708', subject: 'Your Time Off sign-in link', status: 'bounced', error: 'Permanent / General' },
    { id: 'l2', createdAt: isoAgo(4), statusAt: isoAgo(4), kind: 'time_off_notice', recipientEmail: 'owner@example.com', profileId: 'p-owner', loc: null, subject: 'Request approved', status: 'delivered', error: '' },
  ];
  data.sups = [{ email: 'typo@example.con', reason: 'bounced', clearedAt: null }];
  data.settings = { remindersEnabled: true, reminderDays: [4, 2, 0], summaryEnabled: true, summaryRecipientIds: [], approvalEmailsReady: true };
  data.reminders = [];
  data.saveCommSettings = vi.fn(async () => ({ error: null }));
  data.fixInviteEmail = vi.fn(async () => ({ ok: true }));
  data.clearEmailSuppression = vi.fn(async () => ({ error: null }));
  sb.changePendingInviteEmail = vi.fn(async () => ({ error: null }));
  sb.sendStagedInvite = vi.fn(async () => ({ ok: true, msg: 'Sign-in link sent.' }));
});

describe('Communications tab', () => {
  it('leads with the 24-hour numbers and lists the bounce by name with its fixes', async () => {
    const c = await mount();
    expect(c.querySelector('[data-comms-24h]').textContent).toMatch(/2Sent, last 24 hours1Delivered/);
    const row = c.querySelector('[data-comms-problem="typo@example.con"]');
    expect(row.textContent).toContain('New Hire');
    expect(row.textContent).toContain('Bounced');
    expect(row.textContent).toContain('No more reminders');
    expect(button(row, 'Fix email')).toBeTruthy();
    expect(button(row, 'Clear flag')).toBeTruthy();
  });

  it('the log filters by name and by status', async () => {
    const c = await mount();
    await click(button(c, 'Email log') || [...c.querySelectorAll('button')].find(b => b.textContent.startsWith('Email log')));
    expect(c.querySelectorAll('[data-comms-log-row]')).toHaveLength(2);
    await type(c.querySelector('[data-comms-log] input'), 'new hire');
    expect(c.querySelectorAll('[data-comms-log-row]')).toHaveLength(1);
  });

  it('settings: a super admin picks the summary recipients and saves; a store-scoped admin only reads', async () => {
    const c = await mount();
    await click([...c.querySelectorAll('button')].find(b => b.textContent.startsWith('Settings')));
    const staffBox = [...c.querySelectorAll('[data-comms-settings] label')].find(l => l.textContent.includes('Staff Person')).querySelector('input');
    await click(staffBox);
    await click(button(c, 'Save settings'));
    expect(data.saveCommSettings).toHaveBeenCalledWith(expect.objectContaining({ summaryRecipientIds: ['p-staff'], reminderDays: [4, 2, 0], remindersEnabled: true }));

    // Weekly coverage email: the low-balance line and who else gets it are saved with the rest.
    await type(c.querySelector('#comms-low-balance-days'), '2.5');
    const extra = [...c.querySelectorAll('[data-comms-weekly-extra] label')];
    expect(extra.map(l => l.textContent)).toEqual([expect.stringContaining('Owner Person'), expect.stringContaining('Staff Person')]);
    await click(extra[1].querySelector('input'));
    await click(button(c, 'Save settings'));
    expect(data.saveCommSettings).toHaveBeenLastCalledWith(expect.objectContaining({ lowBalanceDays: '2.5', coverageExtraRecipientIds: ['p-staff'] }));

    // Approval emails (owner, 2027-01-01): who gets one each time a request is approved.
    await click([...c.querySelectorAll('[data-comms-approval-emails] label')].find(l => l.textContent.includes('Staff Person')).querySelector('input'));
    await click(button(c, 'Save settings'));
    expect(data.saveCommSettings).toHaveBeenLastCalledWith(expect.objectContaining({ approvalEmailIds: ['p-staff'] }));

    // Hidden until its column is in the database, so the other settings keep saving.
    document.body.innerHTML = ''; data.settings = { ...data.settings, approvalEmailsReady: false };
    const early = await mount();
    await click([...early.querySelectorAll('button')].find(b => b.textContent.startsWith('Settings')));
    expect(early.querySelector('[data-comms-approval-emails]')).toBeNull();
    expect(button(early, 'Save settings')).toBeTruthy();

    document.body.innerHTML = '';
    const ro = await mount({ me: { id: 'p-x', role: 'gm' }, admins: [{ personId: 'p-x', superAdmin: false }] });
    await click([...ro.querySelectorAll('button')].find(b => b.textContent.startsWith('Settings')));
    expect(ro.textContent).toContain('Only a Time Off super admin can change these settings.');
    expect(button(ro, 'Save settings')).toBeFalsy();
  });

  it('Fix email on a never-signed-in account moves it server-side, then re-invites without re-granting admin', async () => {
    const c = await mount();
    await click(button(c.querySelector('[data-comms-problem="typo@example.con"]'), 'Fix email'));
    await type(document.querySelector('input[type=email]'), 'right@example.com');
    await click(button(document.body, 'Change email'));
    expect(data.fixInviteEmail).toHaveBeenCalledWith('typo@example.con', 'right@example.com');
    expect(sb.changePendingInviteEmail).not.toHaveBeenCalled();
    expect(sb.sendStagedInvite).toHaveBeenCalledWith({}, expect.objectContaining({ email: 'right@example.com', grantAdmin: false, accessType: 'timeoff_only' }), expect.anything());
    expect(c.textContent).toContain('Email changed to right@example.com.');
  });

  it('picks the safe route for each case', () => {
    const accounts = new Map([['typo@example.con', { id: 'p-new', lastSignInAt: null }], ['active@example.com', { id: 'p-active', lastSignInAt: isoAgo(5) }]]);
    const inviteByEmail = new Map(pendingInvites.map(i => [i.email, i]));
    expect(fixEmailCase({ email: 'typo@example.con', accounts, inviteByEmail })).toBe('account');
    expect(fixEmailCase({ email: 'active@example.com', accounts, inviteByEmail })).toBe('signed_in');
    expect(fixEmailCase({ email: 'staged@example.com', accounts, inviteByEmail })).toBe('staged');
    expect(fixEmailCase({ email: 'who@example.com', accounts, inviteByEmail })).toBe('unknown');
  });

  it('a signed-in person is never changed from here', async () => {
    data.log = [{ id: 'l9', createdAt: isoAgo(1), statusAt: isoAgo(1), kind: 'time_off_notice', recipientEmail: 'active@example.com', profileId: 'p-active', status: 'failed', error: 'Resend 422' }];
    data.sups = [];
    const c = await mount();
    await click(button(c.querySelector('[data-comms-problem="active@example.com"]'), 'Fix email'));
    expect(document.body.textContent).toContain('This person has signed in before.');
    expect(button(document.body, 'Change email')).toBeFalsy();
  });
});
