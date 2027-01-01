// @ts-nocheck
// Time Off communication console -- browser reads and writes (2026-12-22). Lives beside the lazy Communications tab
// (src/views/time-off-comms.js) rather than in the 12k-line supabase.js so none of it lands in the eager bundle.
// Every reader degrades to an empty result plus an `error` string (never throws), so the tab can say "the database step
// for this isn't applied yet" instead of crashing before supabase/schema-timeoff-comm-console-2026-12-22.sql runs.
import { supabase, writeTimeOffAuditLog } from './supabase.js';
import { normalizeReminderDays } from '../engine/time-off-comms.js';
import { normalizeLowBalanceDays, LOW_BALANCE_DAYS } from '../engine/time-off-digest.js';
import { MAX_HEADS_UP } from '../engine/time-off-heads-up.js';
import { cleanInviteMessage, cleanInviteContact } from '../../supabase/functions/_shared/invite-email.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

export function mapEmailLogRow(r) {
  return {
    id: r.id, createdAt: r.created_at, kind: r.kind, recipientEmail: r.recipient_email, profileId: r.profile_id || null,
    loc: r.loc || null, subject: r.subject || '', status: r.status, statusAt: r.status_at, error: r.error || '',
    source: r.source || '', providerMessageId: r.provider_message_id || null,
  };
}

// Newest first. RLS returns everything to a super admin and only their own stores' rows to a store-scoped admin.
export async function loadEmailLog({ sinceIso = null, limit = 3000 } = {}) {
  if (!supabase) return { rows: [], error: 'Not connected' };
  let q = supabase.from('email_log')
    .select('id, created_at, kind, recipient_email, profile_id, loc, subject, status, status_at, error, source, provider_message_id')
    .order('created_at', { ascending: false }).limit(limit);
  if (sinceIso) q = q.gte('created_at', sinceIso);
  const { data, error } = await q;
  if (error) return { rows: [], error: error.message };
  return { rows: (data || []).map(mapEmailLogRow), error: null };
}

export async function loadEmailSuppressions() {
  if (!supabase) return { rows: [], error: 'Not connected' };
  const { data, error } = await supabase.from('email_suppressions').select('email, reason, detail, first_seen_at, last_event_at, cleared_at');
  if (error) return { rows: [], error: error.message };
  return {
    rows: (data || []).map(s => ({ email: String(s.email || '').toLowerCase(), reason: s.reason, detail: s.detail, firstSeenAt: s.first_seen_at, lastEventAt: s.last_event_at, clearedAt: s.cleared_at })),
    error: null,
  };
}

export async function clearEmailSuppression(email) {
  if (!supabase) return { error: 'Not connected' };
  const e = String(email || '').trim().toLowerCase();
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from('email_suppressions').update({ cleared_at: new Date().toISOString(), cleared_by: auth?.user?.id || null })
    .eq('email', e).is('cleared_at', null);
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'email.clear_flag', targetType: 'email_suppressions', targetId: e });
  return { error: null };
}

export const DEFAULT_COMM_SETTINGS = { remindersEnabled: true, reminderDays: [4, 2, 0], summaryEnabled: true, summaryRecipientIds: [], lowBalanceDays: LOW_BALANCE_DAYS, coverageExtraRecipientIds: [], approvalEmailIds: [], inviteMessage: '' };

export async function loadCommSettings() {
  if (!supabase) return { settings: { ...DEFAULT_COMM_SETTINGS }, error: 'Not connected' };
  const { data, error } = await supabase.from('time_off_comm_settings')
    .select('*').eq('tenant_id', TENANT_ID).limit(1);
  if (error) return { settings: { ...DEFAULT_COMM_SETTINGS }, error: error.message };
  const r = (data && data[0]) || null;
  if (!r) return { settings: { ...DEFAULT_COMM_SETTINGS }, error: null };
  return {
    settings: {
      remindersEnabled: r.reminders_enabled !== false, reminderDays: normalizeReminderDays(r.reminder_days),
      summaryEnabled: r.summary_enabled !== false, summaryRecipientIds: r.summary_recipient_ids || [],
      lowBalanceDays: normalizeLowBalanceDays(r.low_balance_days), coverageExtraRecipientIds: r.coverage_extra_recipient_ids || [], approvalEmailIds: r.approval_email_ids || [], approvalEmailsReady: 'approval_email_ids' in r, inviteMessage: r.invite_message || '', updatedAt: r.updated_at,
    },
    error: null,
  };
}

// Super admins only (RLS). Upsert, so it also works on a database where the seed row is missing.
export async function saveCommSettings(s) {
  if (!supabase) return { error: 'Not connected' };
  const { data: auth } = await supabase.auth.getUser();
  const row = {
    tenant_id: TENANT_ID,
    reminders_enabled: !!s.remindersEnabled,
    reminder_days: normalizeReminderDays(s.reminderDays || []),
    summary_enabled: !!s.summaryEnabled,
    summary_recipient_ids: [...new Set((s.summaryRecipientIds || []).filter(Boolean))],
    low_balance_days: normalizeLowBalanceDays(s.lowBalanceDays),
    coverage_extra_recipient_ids: [...new Set((s.coverageExtraRecipientIds || []).filter(Boolean))],
    // Only once the column is in the database; before that the setting is hidden and the other settings still save.
    ...(s.approvalEmailsReady ? { approval_email_ids: [...new Set((s.approvalEmailIds || []).filter(Boolean))] } : {}),
    invite_message: cleanInviteMessage(s.inviteMessage) || null,
    updated_by: auth?.user?.id || null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('time_off_comm_settings').upsert(row, { onConflict: 'tenant_id' });
  if (error) return { error: error.message };
  await writeTimeOffAuditLog({ action: 'comm_settings.save', targetType: 'time_off_comm_settings', targetId: TENANT_ID, after: row });
  return { error: null };
}

// Who the invite's "Questions" line names, plus the heads-up email text (null = the built-in wording). Kept in org_config:
// any signed-in full-app user can read it, only admin and owner accounts can change it. auth-send-email reads the same row.
const CONTACT_KEY = 'timeoff_invite_contact';
export async function loadInviteContact() {
  const none = { name: '', email: '', headsUp: null };
  if (!supabase) return { contact: none, error: 'Not connected' };
  const { data, error } = await supabase.from('org_config').select('data').eq('key', CONTACT_KEY).eq('tenant_id', TENANT_ID).maybeSingle();
  if (error) return { contact: none, error: error.message };
  return { contact: { ...cleanInviteContact(data?.data), headsUp: data?.data?.headsUp || null }, error: null };
}
export async function saveInviteContact(c) {
  if (!supabase) return { error: 'Not connected' };
  const clean = cleanInviteContact(c);
  if (String(c?.email || '').trim() && !clean.email) return { error: 'That email address does not look right.' };
  const row = { key: CONTACT_KEY, tenant_id: TENANT_ID, data: { ...clean, headsUp: String(c?.headsUp || '').trim().slice(0, MAX_HEADS_UP) || null }, updated_at: new Date().toISOString() };
  const { error } = await supabase.from('org_config').upsert(row, { onConflict: 'key,tenant_id' });
  if (error) return { error: error.code === '42501' ? 'Only an owner or admin account can change this.' : error.message };
  await writeTimeOffAuditLog({ action: 'comm_settings.save', targetType: 'org_config', targetId: CONTACT_KEY, after: row.data });
  return { error: null };
}

// The message for one batch, saved on its invites just before they are sent (auth-send-email reads it from there).
// null = use the standing message from Settings; '' = no message. Reports an error unless every invite took it, so a
// batch never goes out with the wrong text.
export async function saveInviteMessage(emails, message) {
  if (!supabase) return { error: 'Not connected' };
  const list = [...new Set((emails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean))];
  const value = message == null ? null : cleanInviteMessage(message);
  let saved = 0;
  try {
    for (let i = 0; i < list.length; i += 100) {
      const { data, error } = await supabase.from('pending_invites').update({ invite_message: value }).in('email', list.slice(i, i + 100)).select('email');
      if (error) return { error: error.message };
      saved += (data || []).length;
    }
  } catch (e) { return { error: e?.message || 'network error' }; }
  return { error: saved < list.length ? `saved on ${saved} of ${list.length} invites` : null };
}

// The reminder bookkeeping columns from pending_invites (same RLS as the rest of that table).
export async function loadInviteReminderRows() {
  if (!supabase) return { rows: [], error: 'Not connected' };
  const { data, error } = await supabase.from('pending_invites')
    .select('email, invited_at, consumed_at, staged_name, staged_loc, access_type, reminder_anchor, reminder_offsets_sent, last_reminder_at, reminder_count')
    .not('invited_at', 'is', null);
  if (error) return { rows: [], error: error.message };
  return {
    rows: (data || []).map(r => ({
      email: String(r.email || '').toLowerCase(), invitedAt: r.invited_at, consumedAt: r.consumed_at, stagedName: r.staged_name || null,
      stagedLoc: r.staged_loc || null, accessType: r.access_type, reminderAnchor: r.reminder_anchor,
      reminderOffsetsSent: r.reminder_offsets_sent || [], lastReminderAt: r.last_reminder_at, reminderCount: r.reminder_count || 0,
    })),
    error: null,
  };
}

// Changes the login email of an account that has never signed in (supabase/functions/invite-fix-email). Returns
// { ok, error, reason }. reason 'signed_in' means the person must change it themselves.
export async function fixInviteEmail(oldEmail, newEmail) {
  if (!supabase) return { ok: false, error: 'Not connected' };
  try {
    const { data, error } = await supabase.functions.invoke('invite-fix-email', { body: { oldEmail, newEmail } });
    if (error) {
      let body = null;
      try { body = await error.context?.json?.(); } catch { /* no body */ }
      return { ok: false, error: body?.error || error.message || 'Could not change the email', reason: body?.reason || null };
    }
    return { ok: !!data?.ok, error: data?.ok ? null : (data?.error || 'Could not change the email'), warnings: data?.warnings || [] };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}
