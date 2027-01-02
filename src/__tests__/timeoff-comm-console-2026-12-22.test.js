// @ts-nocheck
// Time Off communication console (owner ask 2026-12-21). Covers the reminder rule, the log summaries, the edge-function
// helpers (status only moves forward, webhook signature, logging never throws), the resend-webhook handler, the
// fix-email gate, and the two scheduled scripts run end to end against an in-memory database -- so reverting any call
// site (the queued-row-then-link order, the bookkeeping write, the budget, the recipient list) fails here.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  inviteReminderState, planInviteReminders, normalizeReminderDays, reminderBudget, reminderBookkeepingPatch, isRetryableSendError,
  summarizeEmailLog, commNeedsAttention, buildPersonResolver, filterEmailLog, buildCommSummaryEmail, isSummaryHour,
  describeReminderSchedule, DAY_MS, HOUR_MS,
} from '../engine/time-off-comms.js';
import {
  nextEmailStatus, resendEventStatus, suppressionReason, classifyAuthEmail, verifySvixWebhook, svixSignature, logEmail,
  findQueuedReminder, updateEmailLog,
} from '../../supabase/functions/_shared/email-log.js';
import { handleResendWebhook } from '../../supabase/functions/resend-webhook/handler.js';
import { planFixEmail, isSuperAdminCaller } from '../../supabase/functions/invite-fix-email/plan.js';
import { emailLogKindFor } from '../../supabase/functions/send-push/push-targets.js';
import { createFakeCommsDb } from '../test-utils/fake-comms-db.js';
import { runInviteReminders } from '../../scripts/timeoff-invite-reminders.mjs';
import { runCommSummary, consoleUrlFor } from '../../scripts/timeoff-comm-summary.mjs';

const ROOT = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const T0 = Date.parse('2026-12-23T15:00:00Z');           // first invite sent
const at = (days) => T0 + days * DAY_MS;
const iso = (t) => new Date(t).toISOString();
const ACCT = { id: 'u1', lastSignInAt: null };
const inv = (extra = {}) => ({ email: 'pat@example.com', invitedAt: iso(T0), reminderOffsetsSent: [], ...extra });

describe('reminder rule (default 4 days before, 2 days before, last day)', () => {
  it('defaults and normalizes the configured days', () => {
    expect(normalizeReminderDays(null)).toEqual([4, 2, 0]);
    expect(normalizeReminderDays([0, 2, 2, 9, -1, 4, 'x'])).toEqual([4, 2, 0]);
    expect(normalizeReminderDays([])).toEqual([]);
    expect(describeReminderSchedule([4, 2, 0])).toBe('4 days before, 2 days before, Last day');
  });

  it('walks one invite through its whole week: waiting, each reminder once, then done, then expired', () => {
    const st = (t, i = inv()) => inviteReminderState(i, { now: t, reminderDays: [4, 2, 0], account: ACCT });
    expect(st(at(1)).status).toBe('waiting');
    expect(st(at(1)).nextOffset).toBe(4);
    const d1 = st(at(2.2));                                  // 4.8 days left
    expect([d1.status, d1.dueOffset]).toEqual(['due', 4]);
    const after1 = inv({ reminderAnchor: iso(T0), reminderOffsetsSent: [4], lastReminderAt: iso(at(2.2)) });
    expect(st(at(2.5), after1).status).toBe('waiting');     // 2 not due yet
    const d2 = st(at(4.2), after1);                          // 2.8 days left
    expect([d2.status, d2.dueOffset]).toEqual(['due', 2]);
    const after2 = { ...after1, reminderOffsetsSent: [4, 2], lastReminderAt: iso(at(4.2)) };
    const d3 = st(at(6.2), after2);                          // last day
    expect([d3.status, d3.dueOffset]).toEqual(['due', 0]);
    const after3 = { ...after2, reminderOffsetsSent: [4, 2, 0], lastReminderAt: iso(at(6.2)) };
    expect(st(at(6.9), after3).status).toBe('done');         // no more reminders, link still good
    expect(st(at(13.3), after3).status).toBe('expired');     // the last fresh link has run out
  });

  it('a missed night sends ONE reminder and marks both windows done (no burst)', () => {
    const s = inviteReminderState(inv(), { now: at(4.3), reminderDays: [4, 2, 0], account: ACCT });
    expect(s.status).toBe('due');
    expect(s.dueOffset).toBe(2);
    expect(s.markOffsets.sort()).toEqual([2, 4]);
    expect(reminderBookkeepingPatch({ ...s, invite: { reminderCount: 3 } }, { now: at(4.3) }))
      .toMatchObject({ reminder_anchor: iso(T0), reminder_offsets_sent: [4, 2], reminder_count: 4 });
  });

  it('never sends within 20 hours of the last send', () => {
    const s = inviteReminderState(inv({ reminderAnchor: iso(T0), reminderOffsetsSent: [4], lastReminderAt: iso(at(4.0)) }),
      { now: at(4.5), reminderDays: [4, 2, 0], account: ACCT });
    expect(s.status).toBe('too_soon');
  });

  it('a manual re-invite (invited_at moved) starts a fresh cycle with no client change', () => {
    const moved = inv({ invitedAt: iso(at(5)), reminderAnchor: iso(T0), reminderOffsetsSent: [4, 2], lastReminderAt: iso(at(4.2)) });
    const s = inviteReminderState(moved, { now: at(5 + 2.2), reminderDays: [4, 2, 0], account: ACCT });
    expect([s.status, s.dueOffset]).toEqual(['due', 4]);
    expect(s.offsetsSent).toEqual([]);
  });

  it('skips people who signed in, have no account, never got an invite, or bounced', () => {
    const o = { now: at(2.2), reminderDays: [4, 2, 0] };
    expect(inviteReminderState(inv(), { ...o, account: { id: 'u1', lastSignInAt: iso(at(1)) } }).status).toBe('signed_in');
    expect(inviteReminderState(inv(), { ...o, account: null }).status).toBe('no_account');
    expect(inviteReminderState(inv({ invitedAt: null }), { ...o, account: ACCT }).status).toBe('not_sent');
    expect(inviteReminderState(inv(), { ...o, account: ACCT, suppressed: true }).status).toBe('suppressed');
    expect(inviteReminderState(inv(), { ...o, account: ACCT, reminderDays: [] }).status).toBe('done');
  });

  it('plans the most urgent first, caps at the budget, and reports the rest as deferred', () => {
    const invites = [
      inv({ email: 'a@example.com', invitedAt: iso(at(-2.2)) }),
      inv({ email: 'b@example.com', invitedAt: iso(at(-4.2)) }),
      inv({ email: 'c@example.com', invitedAt: iso(at(-6.2)) }),
    ];
    const accounts = new Map(invites.map(i => [i.email, ACCT]));
    const p = planInviteReminders({ invites, accounts, reminderDays: [4, 2, 0], now: T0, budget: 2 });
    expect(p.due.map(d => d.email)).toEqual(['c@example.com', 'b@example.com']);
    expect(p.deferred.map(d => d.email)).toEqual(['a@example.com']);
    expect(planInviteReminders({ invites, accounts, reminderDays: [4, 2, 0], now: T0, enabled: false }).due).toEqual([]);
  });

  it('budget stays under the Auth sign-in link limit', () => {
    expect(reminderBudget({ maxPerRun: 60, hourlyCap: 100, sentLastHour: 0 })).toBe(60);
    expect(reminderBudget({ maxPerRun: 60, hourlyCap: 100, sentLastHour: 70 })).toBe(30);
    expect(reminderBudget({ maxPerRun: 60, hourlyCap: 100, sentLastHour: 140 })).toBe(0);
    expect(isRetryableSendError({ status: 429, message: 'too many' })).toBe(true);
    expect(isRetryableSendError({ message: 'Resend send failed (422): invalid to address' })).toBe(false);
  });
});

describe('log summaries and needs-attention', () => {
  const now = Date.parse('2026-12-28T14:00:00Z');
  const row = (o) => ({ id: Math.random().toString(36).slice(2), createdAt: iso(now - HOUR_MS), statusAt: iso(now - HOUR_MS), kind: 'invite', recipientEmail: 'x@example.com', status: 'sent', ...o });
  const rows = [
    row({ recipientEmail: 'ok@example.com', status: 'delivered' }),
    row({ recipientEmail: 'bad@example.com', status: 'bounced', error: 'Permanent / General' }),
    row({ recipientEmail: 'fixed@example.com', status: 'failed', createdAt: iso(now - 5 * HOUR_MS) }),
    row({ recipientEmail: 'fixed@example.com', status: 'delivered', createdAt: iso(now - 2 * HOUR_MS) }),
    row({ recipientEmail: 'old@example.com', status: 'delivered', createdAt: iso(now - 3 * DAY_MS) }),
    row({ recipientEmail: 'q@example.com', status: 'queued' }),
  ];
  it('counts the last 24 hours', () => {
    const s = summarizeEmailLog(rows, { now });
    expect(s.total).toBe(5);
    expect(s.attempted).toBe(4);
    expect(s.delivered).toBe(2);
    expect(s.failed).toBe(2);
  });
  it('a later successful send resolves an earlier failure; an active flag always shows', () => {
    const a = commNeedsAttention({ logRows: rows, suppressions: [{ email: 'flagged@example.com', reason: 'complained', clearedAt: null }, { email: 'cleared@example.com', reason: 'bounced', clearedAt: iso(now) }], now });
    expect(a.problems.map(p => p.email).sort()).toEqual(['bad@example.com', 'flagged@example.com']);
  });
  it('a text to a phone is never a follow-up, from the log or from a flag', () => {
    const phone = ['5550100', 'txt.att' + '.net'].join('@');
    const a = commNeedsAttention({ logRows: [row({ recipientEmail: phone, kind: 'other', status: 'bounced' })], suppressions: [{ email: phone, reason: 'bounced', clearedAt: null }], now });
    expect(a.problems).toEqual([]);
  });
  it('an old sign-in address drops off once an email has gone through at the new one, and not before', () => {
    const gone = row({ recipientEmail: 'was@example.com', profileId: 'p1', status: 'bounced', createdAt: iso(now - 5 * HOUR_MS) });
    const flag = [{ email: 'was@example.com', reason: 'bounced', clearedAt: null }];
    const profiles = [{ id: 'p1', email: 'Now@example.com' }];
    const list = (extra, who = profiles) => commNeedsAttention({ logRows: [gone, ...extra], suppressions: flag, profiles: who, now }).problems.map(p => p.email);
    const atNew = (o) => row({ recipientEmail: 'now@example.com', profileId: 'p1', ...o });
    expect(list([])).toEqual(['was@example.com']);
    expect(list([atNew({ status: 'sent' })])).toEqual(['was@example.com']);
    expect(list([atNew({ status: 'bounced' })]).sort()).toEqual(['now@example.com', 'was@example.com']);
    expect(list([atNew({ status: 'delivered', createdAt: iso(now - 9 * HOUR_MS) })])).toEqual(['was@example.com']);
    expect(list([atNew({ status: 'delivered' })])).toEqual([]);
    expect(list([atNew({ status: 'delivered' })], [{ id: 'p1', email: 'was@example.com' }])).toEqual(['was@example.com']);
  });
  it('a Time Off notice that bounced at a work address still shows, even though the person signs in with another', () => {
    const logRows = [row({ recipientEmail: 'work@example.com', profileId: 'p1', kind: 'time_off_notice', status: 'bounced', createdAt: iso(now - 5 * HOUR_MS) }), row({ recipientEmail: 'now@example.com', profileId: 'p1', status: 'delivered' })];
    expect(commNeedsAttention({ logRows, profiles: [{ id: 'p1', email: 'now@example.com' }], now }).problems.map(p => p.email)).toEqual(['work@example.com']);
  });
  it('filters the log by text, kind, status, store and window, resolving names', () => {
    const resolve = buildPersonResolver({ profiles: [{ id: 'p1', name: 'Pat Example', email: 'bad@example.com', accessible_locs: ['0003708'] }] });
    expect(resolve('BAD@example.com', null)).toMatchObject({ name: 'Pat Example', loc: '3708' });
    const f = (o) => filterEmailLog(rows, { now, resolve, ...o }).map(r => r.recipientEmail);
    expect(f({ query: 'pat' })).toEqual(['bad@example.com']);
    expect(f({ status: 'problem' }).sort()).toEqual(['bad@example.com', 'fixed@example.com']);
    expect(f({ loc: '3708' })).toEqual(['bad@example.com']);
    expect(f({ sinceMs: DAY_MS })).not.toContain('old@example.com');
  });
  it('the summary email names people, escapes HTML and links to the console', () => {
    const attention = { problems: [{ email: 'bad@example.com', status: 'bounced', error: '<b>Permanent</b>', at: iso(now) }], expiring: [], expired: [] };
    const resolve = () => ({ name: 'Pat <Example>', loc: '3708' });
    const e = buildCommSummaryEmail({ now, summary: summarizeEmailLog(rows, { now }), attention, consoleUrl: consoleUrlFor('https://app.example'), resolve, storeName: () => 'Store A' });
    expect(e.subject).toMatch(/4 sent, 2 delivered, 2 failed/);
    expect(e.html).toContain('Pat &lt;Example&gt; (Store A)');
    expect(e.html).not.toContain('<b>Permanent</b>');
    expect(e.html).toContain('https://app.example/?panel=time-off&amp;tab=communications');
  });
  it('the summary says how many reminders are due, without the email limit note', () => {
    const e = buildCommSummaryEmail({ now, summary: summarizeEmailLog(rows, { now }), attention: { problems: [], expiring: [], expired: [] }, waiting: 107, consoleUrl: 'https://app.example' });
    expect(e.html).toContain('107 reminders are due and waiting for the next run.');
    expect(e.html).not.toMatch(/limit/i);
  });
  it('8am Central in both winter and summer', () => {
    expect(isSummaryHour(Date.parse('2026-12-28T14:05:00Z'))).toBe(true);   // 8:05 CST
    expect(isSummaryHour(Date.parse('2026-12-28T13:05:00Z'))).toBe(false);  // 7:05 CST
    expect(isSummaryHour(Date.parse('2027-07-01T13:05:00Z'))).toBe(true);   // 8:05 CDT
  });
});

describe('edge-function helpers', () => {
  it('status only moves forward', () => {
    expect(nextEmailStatus('delivered', 'delayed')).toBe('delivered');
    expect(nextEmailStatus('sent', 'delivered')).toBe('delivered');
    expect(nextEmailStatus('delivered', 'complained')).toBe('complained');
    expect(nextEmailStatus('bounced', 'sent')).toBe('bounced');
    expect(resendEventStatus('email.delivery_delayed')).toBe('delayed');
    expect(resendEventStatus('email.opened')).toBe(null);
  });
  it('only permanent bounces and complaints flag an address', () => {
    expect(suppressionReason('bounced', { bounce: { type: 'Permanent' } })).toBe('bounced');
    expect(suppressionReason('bounced', { bounce: { type: 'Transient' } })).toBe(null);
    expect(suppressionReason('bounced', {})).toBe('bounced');
    expect(suppressionReason('complained', {})).toBe('complained');
    expect(suppressionReason('delivered', {})).toBe(null);
  });
  it('classifies auth emails', () => {
    expect(classifyAuthEmail({ actionType: 'magiclink', hasInvite: true, everSignedIn: false })).toBe('invite');
    expect(classifyAuthEmail({ actionType: 'magiclink', hasInvite: true, everSignedIn: true })).toBe('sign_in');
    expect(classifyAuthEmail({ actionType: 'magiclink', reminderClaimed: true })).toBe('invite_reminder');
    expect(classifyAuthEmail({ actionType: 'recovery' })).toBe('auth_other');
  });
  it('logging never throws and never blocks, even when the database errors or throws', async () => {
    const throwing = { from: () => { throw new Error('boom'); } };
    await expect(logEmail(throwing, { kind: 'invite', email: 'a@example.com' })).resolves.toBe(null);
    await expect(updateEmailLog(throwing, 'id', { status: 'sent' })).resolves.toBe(false);
    await expect(findQueuedReminder(throwing, 'a@example.com')).resolves.toBe(null);
    const db = createFakeCommsDb({}, { failOn: (t, op) => (t === 'email_log' && op === 'insert' ? 'relation "email_log" does not exist' : null) });
    await expect(logEmail(db, { kind: 'invite', email: 'a@example.com' })).resolves.toBe(null);
  });
  it('a sender insert that collides with a webhook placeholder fills in the descriptive fields and keeps the status', async () => {
    const db = createFakeCommsDb({ email_log: [{ id: 'x', kind: 'other', recipient_email: 'a@example.com', provider_message_id: 'm1', status: 'bounced' }] });
    await logEmail(db, { kind: 'invite', email: 'A@example.com', subject: 'Your Time Off sign-in link', providerMessageId: 'm1', status: 'sent', source: 'auth-send-email' });
    expect(db.tables.email_log).toHaveLength(1);
    expect(db.tables.email_log[0]).toMatchObject({ kind: 'invite', status: 'bounced', subject: 'Your Time Off sign-in link' });
  });
  it('send-push logs announcements and Time Off notices as their own kinds', () => {
    expect(emailLogKindFor({ type: 'time_off', payload: { announcementId: 'a' } })).toBe('announcement');
    expect(emailLogKindFor({ type: 'time_off', payload: {} })).toBe('time_off_notice');
    expect(emailLogKindFor({ type: 'movers' })).toBe('notice');
  });
});

describe('resend-webhook', () => {
  const SECRET = 'whsec_' + Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const nowSec = 1_800_000_000;
  async function signedReq(evt, { secret = SECRET, ts = nowSec, tamper = false } = {}) {
    const body = JSON.stringify(evt);
    const sig = await svixSignature(secret, 'msg_1', String(ts), body);
    return new Request('https://x/functions/v1/resend-webhook', {
      method: 'POST', body: tamper ? body.replace('delivered', 'bounced') : body,
      headers: { 'svix-id': 'msg_1', 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` },
    });
  }
  const delivered = { type: 'email.delivered', created_at: '2026-12-28T14:00:00Z', data: { email_id: 'm1', to: ['a@example.com'] } };

  it('rejects unsigned, mis-signed and stale calls', async () => {
    const db = createFakeCommsDb({ email_log: [{ id: 'r1', provider_message_id: 'm1', status: 'sent', recipient_email: 'a@example.com' }] });
    const unsigned = new Request('https://x', { method: 'POST', body: JSON.stringify(delivered) });
    expect((await handleResendWebhook(unsigned, { svc: db, secret: SECRET, nowSec })).status).toBe(401);
    expect((await handleResendWebhook(await signedReq(delivered, { tamper: true }), { svc: db, secret: SECRET, nowSec })).status).toBe(401);
    expect((await handleResendWebhook(await signedReq(delivered, { ts: nowSec - 3600 }), { svc: db, secret: SECRET, nowSec })).status).toBe(401);
    expect((await handleResendWebhook(await signedReq(delivered), { svc: db, secret: '', nowSec })).status).toBe(401);
    expect(db.tables.email_log[0].status).toBe('sent');
    const v = await verifySvixWebhook({ secret: SECRET, headers: { 'svix-id': 'a', 'svix-timestamp': String(nowSec), 'svix-signature': 'v1,nope' }, body: '{}', nowSec });
    expect(v.ok).toBe(false);
  });

  it('moves a logged email forward and never backward', async () => {
    const db = createFakeCommsDb({ email_log: [{ id: 'r1', provider_message_id: 'm1', status: 'sent', recipient_email: 'a@example.com' }] });
    const r = await (await handleResendWebhook(await signedReq(delivered), { svc: db, secret: SECRET, nowSec })).json();
    expect(r.updated).toBe(true);
    expect(db.tables.email_log[0].status).toBe('delivered');
    await handleResendWebhook(await signedReq({ ...delivered, type: 'email.delivery_delayed' }), { svc: db, secret: SECRET, nowSec });
    expect(db.tables.email_log[0].status).toBe('delivered');
  });

  it('a permanent bounce flags the address; a transient one does not; an unknown-id bounce is still recorded', async () => {
    const db = createFakeCommsDb({ email_log: [{ id: 'r1', provider_message_id: 'm1', status: 'delivered', recipient_email: 'a@example.com' }] });
    await handleResendWebhook(await signedReq({ type: 'email.bounced', data: { email_id: 'm1', to: ['a@example.com'], bounce: { type: 'Permanent', subType: 'General', message: 'no such user' } } }), { svc: db, secret: SECRET, nowSec });
    expect(db.tables.email_log[0]).toMatchObject({ status: 'bounced', error: 'Permanent / General / no such user' });
    expect(db.tables.email_suppressions).toEqual([expect.objectContaining({ email: 'a@example.com', reason: 'bounced', cleared_at: null })]);
    await handleResendWebhook(await signedReq({ type: 'email.bounced', data: { email_id: 'm9', to: ['b@example.com'], bounce: { type: 'Transient' } } }), { svc: db, secret: SECRET, nowSec });
    expect(db.tables.email_log.find(r => r.provider_message_id === 'm9')).toMatchObject({ kind: 'other', status: 'bounced', recipient_email: 'b@example.com' });
    expect(db.tables.email_suppressions).toHaveLength(1);
    const ign = await (await handleResendWebhook(await signedReq({ type: 'email.opened', data: { email_id: 'm1' } }), { svc: db, secret: SECRET, nowSec })).json();
    expect(ign.ignored).toBe('email.opened');
  });
});

describe('fix email gate (invite-fix-email)', () => {
  const target = { profile: { id: 'u1', email: 'old@example.com', role: 'manager' }, authUser: { id: 'u1', last_sign_in_at: null } };
  const base = { caller: { id: 's1', role: 'office_staff' }, adminRows: [{ person_id: 's1', super_admin: true }], oldEmail: 'old@example.com', newEmail: 'new@example.com', target };
  it('changes a never-signed-in account for a super admin', () => {
    expect(planFixEmail(base)).toEqual({ action: 'change', from: 'old@example.com', to: 'new@example.com', userId: 'u1' });
  });
  it('refuses a store-scoped admin, a signed-in account, an admin account and a taken address', () => {
    expect(planFixEmail({ ...base, adminRows: [{ person_id: 's1', super_admin: false }] }).action).toBe('forbidden');
    expect(isSuperAdminCaller({ id: 'o', role: 'owner' }, [])).toBe(true);
    expect(planFixEmail({ ...base, target: { ...target, authUser: { id: 'u1', last_sign_in_at: '2026-12-24T00:00:00Z' } } }).action).toBe('signed_in');
    expect(planFixEmail({ ...base, target: { ...target, profile: { ...target.profile, role: 'owner' } } }).action).toBe('protected');
    expect(planFixEmail({ ...base, newEmailTaken: true }).action).toBe('taken');
    expect(planFixEmail({ ...base, target: { profile: null, authUser: null } }).action).toBe('no_account');
  });
});

describe('scripts/timeoff-invite-reminders.mjs (end to end against an in-memory database)', () => {
  const now = new Date('2027-01-02T16:13:00Z'); // 10:13am Chicago: reminders only send in the daytime, so not the real clock
  const ago = (d) => new Date(now.getTime() - d * DAY_MS).toISOString();
  function setup({ settings = { reminders_enabled: true, reminder_days: [4, 2, 0] }, recentSends = 0, otpError = null } = {}) {
    const db = createFakeCommsDb({
      time_off_comm_settings: [{ tenant_id: '00000000-0000-0000-0000-000000000001', ...settings }],
      pending_invites: [
        { email: 'due@example.com', invited_at: ago(2.3), staged_loc: '0003708', reminder_offsets_sent: [], reminder_count: 0 },
        { email: 'signedin@example.com', invited_at: ago(2.3), reminder_offsets_sent: [] },
        { email: 'bounced@example.com', invited_at: ago(2.3), reminder_offsets_sent: [] },
        { email: 'fresh@example.com', invited_at: ago(0.5), reminder_offsets_sent: [] },
        { email: 'staged@example.com', invited_at: null, reminder_offsets_sent: [] },
      ],
      email_suppressions: [{ email: 'bounced@example.com', reason: 'bounced', cleared_at: null }],
      email_log: Array.from({ length: recentSends }, (_, i) => ({ id: 'old' + i, kind: 'invite', recipient_email: `w${i}@example.com`, status: 'sent', created_at: new Date(now.getTime() - 10 * 60 * 1000).toISOString() })),
    }, { users: [
      { id: 'u-due', email: 'due@example.com', last_sign_in_at: null },
      { id: 'u-in', email: 'signedin@example.com', last_sign_in_at: ago(1) },
      { id: 'u-b', email: 'bounced@example.com', last_sign_in_at: null },
      { id: 'u-f', email: 'fresh@example.com', last_sign_in_at: null },
    ] });
    const calls = [];
    const otp = { auth: { signInWithOtp: vi.fn(async (args) => {
      // The queued row must already exist when Auth calls the hook -- that is how the email becomes a reminder.
      calls.push({ args, queued: db.tables.email_log.filter(r => r.status === 'queued' && r.recipient_email === args.email).length });
      return { error: otpError };
    }) } };
    return { db, otp, calls };
  }
  const run = (s, o = {}) => runInviteReminders({ db: s.db, otp: s.otp, now, spacingMs: 0, log: () => {}, ...o });

  it('sends only to the one person who is due, queues the log row first, and records the reminder', async () => {
    const s = setup();
    const r = await run(s);
    expect(r).toMatchObject({ sent: 1, failed: 0, deferred: 0 });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].args).toEqual({ email: 'due@example.com', options: { shouldCreateUser: false, emailRedirectTo: 'https://meridianbi.vercel.app/' } });
    expect(s.calls[0].queued).toBe(1);
    const q = s.db.tables.email_log.find(r => r.kind === 'invite_reminder');
    expect(q).toMatchObject({ recipient_email: 'due@example.com', loc: '3708', profile_id: 'u-due', meta: { offset: 4 } });
    const pi = s.db.tables.pending_invites.find(p => p.email === 'due@example.com');
    expect(pi.reminder_offsets_sent).toEqual([4]);
    expect(pi.reminder_count).toBe(1);
    expect(pi.reminder_anchor).toBe(pi.invited_at);
    // A second run the same night sends nothing more.
    const again = await run(s);
    expect(again.sent).toBe(0);
    expect(s.calls).toHaveLength(1);
  });

  it('defers instead of sending past the hourly budget', async () => {
    const s = setup({ recentSends: 100 });
    const r = await run(s);
    expect(r).toMatchObject({ sent: 0, deferred: 1, budget: 0 });
    expect(s.otp.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('a refused address is marked failed and not retried; a rate limit is retried next run', async () => {
    const s = setup({ otpError: { status: 422, message: 'Resend send failed (422): invalid to' } });
    const r = await run(s);
    expect(r.failed).toBe(1);
    expect(s.db.tables.email_log.find(r => r.kind === 'invite_reminder')).toMatchObject({ status: 'failed', error: expect.stringMatching(/422/) });
    expect(s.db.tables.pending_invites.find(p => p.email === 'due@example.com').reminder_offsets_sent).toEqual([4]);

    const s2 = setup({ otpError: { status: 429, message: 'email rate limit exceeded' } });
    await run(s2);
    expect(s2.db.tables.pending_invites.find(p => p.email === 'due@example.com').reminder_offsets_sent).toEqual([]);
  });

  it('turned off in Settings, or a dry run, sends nothing', async () => {
    const off = setup({ settings: { reminders_enabled: false, reminder_days: [4, 2, 0] } });
    expect((await run(off)).skipped).toBe('disabled');
    const dry = setup();
    const r = await run(dry, { dryRun: true });
    expect(dry.otp.auth.signInWithOtp).not.toHaveBeenCalled();
    expect(dry.db.tables.email_log.filter(x => x.kind === 'invite_reminder')).toHaveLength(0);
    expect(r.due).toBe(1);
  });
});

describe('scripts/timeoff-comm-summary.mjs (end to end against an in-memory database)', () => {
  const now = new Date();
  const eightAm = new Date('2026-12-28T14:05:00Z');
  function setup({ recipients = ['p-owner', 'p-staff'], prior = [] } = {}) {
    const db = createFakeCommsDb({
      time_off_comm_settings: [{ tenant_id: '00000000-0000-0000-0000-000000000001', summary_enabled: true, summary_recipient_ids: recipients, reminder_days: [4, 2, 0] }],
      profiles: [
        { id: 'p-owner', name: 'Owner Person', email: 'owner@example.com', accessible_locs: null },
        { id: 'p-staff', name: 'Staff Person', email: 'staff@example.com', accessible_locs: null },
        { id: 'p-other', name: 'Other Admin', email: 'other@example.com', accessible_locs: null },
        { id: 'p-crew', name: 'Crew Person', email: 'crew@example.com', accessible_locs: ['0003708'] },
      ],
      email_log: [
        { id: 'l1', kind: 'invite', recipient_email: 'crew@example.com', profile_id: 'p-crew', status: 'bounced', error: 'Permanent', created_at: new Date(now.getTime() - HOUR_MS).toISOString(), status_at: new Date(now.getTime() - HOUR_MS).toISOString() },
        ...prior,
      ],
      pending_invites: [], email_suppressions: [],
    });
    const sent = [];
    const send = vi.fn(async (m) => { sent.push(m); return { ok: true, id: 'res_' + sent.length, error: null }; });
    return { db, send, sent };
  }
  const run = (s, o = {}) => runCommSummary({ db: s.db, send: s.send, now, force: true, log: () => {}, ...o });
  it('leaves out an address its person has moved on from, and still lists a real bounce', async () => {
    const ago = (h) => new Date(now.getTime() - h * HOUR_MS).toISOString();
    const s = setup({ prior: [
      { id: 'm1', kind: 'invite', recipient_email: 'gone@example.com', profile_id: 'p-other', status: 'bounced', created_at: ago(9), status_at: ago(9) },
      { id: 'm2', kind: 'invite', recipient_email: 'other@example.com', profile_id: 'p-other', status: 'delivered', created_at: ago(3), status_at: ago(3) },
    ] });
    await run(s);
    expect(s.sent[0].html).toContain('crew@example.com');
    expect(s.sent[0].html).not.toContain('gone@example.com');
  });

  it('goes only to the configured recipients, names the failure, and logs itself', async () => {
    const s = setup();
    const r = await run(s);
    expect(r.sent).toBe(2);
    expect(s.sent.map(m => m.to).sort()).toEqual(['owner@example.com', 'staff@example.com']);
    expect(s.sent[0].html).toContain('Crew Person');
    expect(s.sent[0].fromName).toBe('Time Off');
    const logged = s.db.tables.email_log.filter(x => x.kind === 'admin_summary');
    expect(logged.map(x => x.provider_message_id).sort()).toEqual(['res_1', 'res_2']);
  });

  it('nobody picked means nothing sent; outside 8am or already sent today means nothing sent', async () => {
    const none = setup({ recipients: [] });
    expect((await run(none)).skipped).toBe('no_recipients');
    const early = setup();
    expect((await run(early, { force: false, now: new Date('2026-12-28T13:05:00Z') })).skipped).toBe('hour');
    const dup = setup({ prior: [{ id: 's0', kind: 'admin_summary', recipient_email: 'owner@example.com', status: 'sent', created_at: new Date(eightAm.getTime() - HOUR_MS).toISOString() }] });
    expect((await run(dup, { force: false, now: eightAm })).skipped).toBe('already_sent');
    expect(dup.send).not.toHaveBeenCalled();
  });
});

describe('wiring (would fail if a call site were reverted)', () => {
  it('auth-send-email logs every send, claims queued reminders and tags the subject', () => {
    const src = read('supabase/functions/auth-send-email/index.ts');
    expect(src).toMatch(/from '\.\.\/_shared\/email-log\.js'/);
    expect(src).toMatch(/findQueuedReminder\(supabase, email\)/);
    expect(src).toMatch(/magicLinkEmail\(\{ timeOffOnly, firstName: who, url, code, reminder, message, saveSteps: logCtx\.kind !== 'sign_in', contact \}\)/);
    expect(src).toMatch(/const providerMessageId = await sendViaResend/);
    expect(src).toMatch(/source: 'auth-send-email'/);
  });
  it('send-push logs each email with its Resend id', () => {
    const src = read('supabase/functions/send-push/index.ts');
    expect(src).toMatch(/logEmail\(svc, \{ \.\.\.logBase\(to\), status: 'sent', providerMessageId: await resendMessageId\(resp\) \}\)/);
    expect(src).toMatch(/status: 'failed'/);
  });
  it('both new workflows are watched for failures', () => {
    const watch = read('.github/workflows/sync-failure-watch.yml');
    for (const f of ['time-off-invite-reminders.yml', 'time-off-comm-summary.yml']) {
      const name = read('.github/workflows/' + f).match(/^name:\s*(.+)$/m)[1].trim();
      expect(watch).toContain(`      - ${name}\n`);
    }
  });
  it('the Communications tab is admin-only and rendered lazily', async () => {
    const { visibleTimeOffTabs } = await import('../views/time-off.js');
    expect(visibleTimeOffTabs({ isAdmin: true, iOversee: true }).map(t => t.id)).toContain('communications');
    expect(visibleTimeOffTabs({ isAdmin: false, iOversee: true }).map(t => t.id)).not.toContain('communications');
    const src = read('src/views/time-off.js');
    expect(src).toMatch(/React\.lazy\(\(\) => import\('\.\/time-off-comms\.js'\)\)/);
    expect(src).toMatch(/tab === 'communications' && effectiveAdmin && h\(React\.Suspense/);
  });
});
