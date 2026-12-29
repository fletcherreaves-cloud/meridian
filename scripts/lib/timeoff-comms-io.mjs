// scripts/lib/timeoff-comms-io.mjs -- the database reads both Time Off communication jobs share
// (scripts/timeoff-invite-reminders.mjs, scripts/timeoff-comm-summary.mjs). Service-role client only. Every reader
// returns plain camelCase rows so src/engine/time-off-comms.js (pure) can decide everything.

import { normalizeReminderDays, normEmail, HOUR_MS } from '../../src/engine/time-off-comms.js';

const PAGE = 1000;
export const TENANT_ID = '00000000-0000-0000-0000-000000000001';

export async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

// Missing row (SQL not applied yet) -> the owner's defaults with nobody to summarize to.
export async function loadCommSettings(db) {
  const { data, error } = await db.from('time_off_comm_settings')
    .select('reminders_enabled, reminder_days, summary_enabled, summary_recipient_ids').eq('tenant_id', TENANT_ID).limit(1);
  if (error) throw new Error('load time_off_comm_settings: ' + error.message);
  const r = (data && data[0]) || {};
  return {
    remindersEnabled: r.reminders_enabled !== false,
    reminderDays: normalizeReminderDays(r.reminder_days),
    summaryEnabled: r.summary_enabled !== false,
    summaryRecipientIds: Array.isArray(r.summary_recipient_ids) ? r.summary_recipient_ids : [],
  };
}

// Invites that were actually sent (invited_at set). The reminder columns come from the 2026-12-22 schema file.
export async function loadSentInvites(db) {
  const rows = await pageAll(() => db.from('pending_invites')
    .select('email, staged_name, staged_loc, access_type, invited_at, reminder_anchor, reminder_offsets_sent, last_reminder_at, reminder_count')
    .not('invited_at', 'is', null));
  return rows.map(r => ({
    email: normEmail(r.email), stagedName: r.staged_name || null, stagedLoc: r.staged_loc || null, accessType: r.access_type,
    invitedAt: r.invited_at, reminderAnchor: r.reminder_anchor, reminderOffsetsSent: r.reminder_offsets_sent || [],
    lastReminderAt: r.last_reminder_at, reminderCount: r.reminder_count || 0,
  }));
}

// auth.users: email -> { id, lastSignInAt }. last_sign_in_at is the only real "has signed in" signal
// (pending_invites.consumed_at is stamped when the account is CREATED, at send time).
export async function loadAccounts(db) {
  const map = new Map();
  const perPage = 200;
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error('listUsers: ' + error.message);
    const users = data?.users || [];
    for (const u of users) if (u.email) map.set(normEmail(u.email), { id: u.id, lastSignInAt: u.last_sign_in_at || null });
    if (users.length < perPage) break;
  }
  // Someone who changed their email since the invite is still the same account: the email log ties the invited address to it, so
  // they count as signed in and are never reminded at the old address.
  const byId = new Map([...map.values()].map(a => [a.id, a]));
  const log = await pageAll(() => db.from('email_log').select('id, profile_id, recipient_email').eq('kind', 'invite').not('profile_id', 'is', null));
  for (const l of log) {
    const invited = normEmail(l.recipient_email);
    if (invited && !map.has(invited) && byId.has(l.profile_id)) map.set(invited, byId.get(l.profile_id));
  }
  return map;
}

export async function loadSuppressions(db) {
  const { data, error } = await db.from('email_suppressions').select('email, reason, detail, last_event_at, cleared_at');
  if (error) throw new Error('load email_suppressions: ' + error.message);
  return (data || []).map(s => ({ email: normEmail(s.email), reason: s.reason, detail: s.detail, lastEventAt: s.last_event_at, clearedAt: s.cleared_at }));
}

export const activeSuppressedSet = (sups) => new Set(sups.filter(s => !s.clearedAt).map(s => s.email));

// Sign-in links (invite / reminder / sign-in) the project sent in the trailing hour, from our own log: they all count
// against the same Auth OTP limit.
export async function countRecentLinkSends(db, now = new Date()) {
  const since = new Date(now.getTime() - HOUR_MS).toISOString();
  const { data, error } = await db.from('email_log').select('id')
    .in('kind', ['invite', 'invite_reminder', 'sign_in']).gte('created_at', since);
  if (error) throw new Error('count recent sends: ' + error.message);
  return (data || []).length;
}

export async function loadEmailLogSince(db, sinceIso) {
  const rows = await pageAll(() => db.from('email_log')
    .select('id, created_at, kind, recipient_email, profile_id, loc, subject, status, status_at, error, source')
    .gte('created_at', sinceIso).order('created_at', { ascending: false }));
  return rows.map(mapLogRow);
}

export function mapLogRow(r) {
  return {
    id: r.id, createdAt: r.created_at, kind: r.kind, recipientEmail: r.recipient_email, profileId: r.profile_id || null,
    loc: r.loc || null, subject: r.subject || '', status: r.status, statusAt: r.status_at, error: r.error || '', source: r.source || '',
  };
}

export async function loadProfilesLite(db) {
  return pageAll(() => db.from('profiles').select('id, name, email, accessible_locs'));
}
