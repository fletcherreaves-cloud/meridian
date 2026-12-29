// @vitest-environment happy-dom
// @ts-nocheck
// Owner, 2026-12-28: "what happens if user changes their email here", "let's wire to where we know where original invite was sent
// in app", "Should also show updated email as well in app".
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { emailChangeSends, emailChangeEmail, genericEmail } from '../../supabase/functions/_shared/invite-email.js';
import { buildEligibleRoster, inviteAcceptanceReport, inviteAcceptanceReportCsvRows, originalInviteFor } from '../engine/time-off.js';
import { planInviteReminders } from '../engine/time-off-comms.js';
import { planAccountEmailSync, syncAccountEmails } from '../../scripts/lib/timeoff-account-email-sync.mjs';
import { loadAccounts } from '../../scripts/lib/timeoff-comms-io.mjs';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), supabase: null }));

const OLD = 'old@example.com', NEW = 'new@example.com';
const profile = { id: 'p1', name: 'Dee Ray', email: NEW, role: 'gm', accessible_locs: ['3708'], person: 'g1' };
const invite = { email: OLD, profileId: 'p1', invitedAt: '2026-12-29T18:00:00Z', consumedAt: '2026-12-29T18:00:00Z', stagedLoc: '3708', role: 'gm', stagedName: 'Dee Ray' };

describe('the confirmation emails', () => {
  it('go to both addresses, each with its own link (Supabase crosses the field names)', () => {
    expect(emailChangeSends({ currentEmail: OLD, newEmail: NEW, tokenHash: 'for-new', tokenHashNew: 'for-current' }))
      .toEqual([{ to: NEW, tokenHash: 'for-new', which: 'new' }, { to: OLD, tokenHash: 'for-current', which: 'current' }]);
    expect(emailChangeSends({ currentEmail: OLD, newEmail: NEW, tokenHash: 'h' })).toEqual([{ to: NEW, tokenHash: 'h', which: 'new' }]);
    const src = readFileSync('supabase/functions/auth-send-email/index.ts', 'utf8');
    expect(src).toMatch(/for \(const s of sends\)[\s\S]{0,700}sendViaResend\(s\.to,/);
  });
  it('say Time Off, name the new address and say to open both', () => {
    const m = emailChangeEmail({ firstName: 'Dee', url: 'https://x/y', which: 'new', newEmail: '<b>' + NEW });
    expect(m.html).toContain('Open both to finish'); expect(m.html).toContain('&lt;b&gt;' + NEW); expect(m.html + m.subject).not.toMatch(/meridian/i);
    expect(emailChangeEmail({ both: false, newEmail: NEW }).html).not.toContain('Open both');
  });
  it('a password reset says Time Off for Time Off people and Meridian for the full app', () => {
    expect(genericEmail('recovery', 'u', '123456', { timeOffOnly: true }).html).not.toMatch(/meridian/i);
    expect(genericEmail('recovery', 'u', '123456').html).toContain('Meridian');
  });
});

describe('in the app after a change', () => {
  const contact = [{ personKey: 'g1', email: 'lifelenz@example.com' }];
  it('Users leads with the address the person signs in with, not the LifeLenz one', () => {
    const [row] = buildEligibleRoster({ profiles: [profile], lifelenzContact: contact });
    expect(row).toMatchObject({ preferredEmail: NEW, accountEmail: NEW, email: 'lifelenz@example.com' });
  });
  it('Invite Status keeps one row: the new email, and where the invite went', () => {
    const r = inviteAcceptanceReport({ pendingInvites: [invite], profiles: [profile], lastLogins: { p1: '2026-12-30T00:00:00Z' } });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ email: NEW, invitedTo: OLD, status: 'accepted', profileId: 'p1' });
    const { headers, rows } = inviteAcceptanceReportCsvRows(r);
    expect(rows[0][headers.indexOf('Email')]).toBe(NEW); expect(rows[0][headers.indexOf('Invite sent to')]).toBe(OLD);
  });
  it('the original invite is found by account, by address before any change, and is null when none was sent', () => {
    expect(originalInviteFor({ personId: 'p1', accountEmail: NEW }, [invite])).toEqual({ email: OLD, invitedAt: invite.invitedAt });
    expect(originalInviteFor({ personId: 'p1', accountEmail: OLD }, [{ ...invite, profileId: null }])?.email).toBe(OLD);
    expect(originalInviteFor({ personId: 'p1', accountEmail: OLD }, [{ ...invite, invitedAt: null }])).toBeNull();
  });
  it('the person card shows both, to an admin only', async () => {
    const { PersonDrilldownModal } = await import('../views/time-off.js');
    const [person] = buildEligibleRoster({ profiles: [profile], lifelenzContact: contact });
    for (const isAdmin of [true, false]) {
      const el = document.createElement('div'); document.body.appendChild(el); const root = createRoot(el);
      await act(async () => { root.render(React.createElement(PersonDrilldownModal, { person, me: { id: 'a', role: 'admin' }, isAdmin, balances: [], requests: [], accountStatus: [], statusChanges: [], policies: [], onClose() {}, pendingInvites: [invite] })); });
      const text = document.body.textContent;
      expect(text).toContain(NEW);
      expect(text.includes('Original invite sent to: ' + OLD)).toBe(isAdmin);
      await act(async () => root.unmount()); el.remove();
    }
  });
});

describe('the scheduled jobs', () => {
  const fakeDb = ({ users, profiles, log = [] }) => {
    const writes = [];
    const table = (t) => {
      const rows = t === 'profiles' ? profiles : t === 'email_log' ? log : [];
      const q = { select: () => q, eq: () => q, not: () => q, order: () => q, range: async () => ({ data: rows }),
        update: (v) => ({ eq: async (_c, id) => { writes.push([t, id, v]); return {}; } }), insert: async (v) => { writes.push([t, 'insert', v]); return {}; } };
      return q;
    };
    return { writes, from: table, auth: { admin: { listUsers: async () => ({ data: { users } }) } } };
  };
  it('copies a confirmed new email to the person, records it, and logs no addresses', async () => {
    const db = fakeDb({ users: [{ id: 'p1', email: NEW }, { id: 'p2', email: 'Same@example.com' }], profiles: [{ id: 'p1', email: OLD }, { id: 'p2', email: 'same@example.com' }] });
    const lines = [];
    expect(await syncAccountEmails(db, { log: l => lines.push(l) })).toBe(1);
    expect(db.writes[0]).toEqual(['profiles', 'p1', { email: NEW }]);
    expect(db.writes[1][2]).toMatchObject({ action: 'account.email_changed', before_data: { email: OLD }, after_data: { email: NEW } });
    expect(lines.join()).not.toContain('@');
    expect(planAccountEmailSync({ users: [{ id: 'm', email: NEW }], profiles: [{ id: 'm', email: OLD, merged_into: 'x' }] })).toEqual([]);
    expect(readFileSync('scripts/time-off-escalate.mjs', 'utf8')).toContain('await syncAccountEmails(db)');
  });
  it('someone who changed their email is never reminded at the old address', async () => {
    const accounts = await loadAccounts(fakeDb({ users: [{ id: 'p1', email: NEW, last_sign_in_at: '2026-12-30T00:00:00Z' }], profiles: [], log: [{ id: 'l', profile_id: 'p1', recipient_email: OLD }] }));
    const args = { invites: [{ email: OLD, invitedAt: '2026-12-29T18:00:00Z', reminderOffsetsSent: [], reminderCount: 0 }], reminderDays: [2, 4], now: new Date('2027-01-01T12:00:00Z') };
    const plan = planInviteReminders({ ...args, accounts });
    expect(plan.due).toHaveLength(0); expect(plan.counts).toEqual({ signed_in: 1 });
  });
  it('the reminder and digest jobs print no names or addresses', () => {
    for (const f of ['timeoff-invite-reminders', 'timeoff-comm-summary', 'timeoff-coverage-digest']) {
      const logs = readFileSync(`scripts/${f}.mjs`, 'utf8').split('\n').filter(l => /\blog\(/.test(l)).join('\n');
      expect(logs).not.toMatch(/\$\{(email|to|delivery\.to|d\.recipient\.(name|email))\}/);
    }
  });
});
