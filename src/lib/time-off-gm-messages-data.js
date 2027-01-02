// @ts-nocheck
// Time Off > Messages: a GM messages the managers at their own store (owner, 2026-12-21 and 2027-01-01). Lazy-loaded with
// src/views/time-off-gm-messages.js. Who can be reached is decided in the database (schema-timeoff-gm-messages-2027-01-01.sql),
// never here: a GM cannot write the announcement tables, only call these functions.
import { supabase, notifyTimeOffEvent, writeTimeOffAuditLog } from './supabase.js';

export const GM_MESSAGE_LIMITS = { title: 120, body: 2000 };
const NOT_READY = 'Messages aren\'t set up yet. Nothing was sent.';
const friendly = (error) => (error?.code === 'PGRST202' ? NOT_READY : error?.message || 'Something went wrong. Nothing was sent.');

export async function loadMyManagers() {
  if (!supabase) return { rows: [], error: 'Supabase not configured' };
  const { data, error } = await supabase.rpc('time_off_my_managers');
  return error ? { rows: [], error: friendly(error) } : { rows: data || [], error: null };
}

export async function loadMyManagerMessages() {
  if (!supabase) return { rows: [], error: 'Supabase not configured' };
  const { data, error } = await supabase.rpc('time_off_my_manager_messages');
  if (error) return { rows: [], error: friendly(error) };
  return { error: null, rows: (data || []).map(r => ({ id: r.id, title: r.title, body: r.body, channels: r.channels || [], createdAt: r.created_at, active: !!r.active, sentTo: r.sent_to, seen: r.seen, waitingOn: r.waiting_on || [] })) };
}

// Saves the message first (that is what makes the alert show at sign-in), then rings the bell and sends the email for each
// person, a few at a time. Resolves { error, sentTo, missed }: `missed` counts people whose bell or email could not be queued.
export async function sendManagerMessage({ title, body, channels, personIds }) {
  if (!supabase) return { error: 'Supabase not configured' };
  const t = String(title || '').trim(), b = String(body || '').trim();
  const { data, error } = await supabase.rpc('time_off_send_manager_message', { p_title: t, p_body: b, p_channels: channels, p_person_ids: personIds });
  if (error) return { error: friendly(error) };
  const rows = data || [];
  const inApp = channels.includes('alert'), email = channels.includes('email');
  let missed = 0;
  for (let i = 0; i < rows.length; i += 4) {
    const done = await Promise.all(rows.slice(i, i + 4).map(r => notifyTimeOffEvent({
      userId: r.person_id, title: `Message from ${r.from_name}: ${t}`, detail: b, loc: r.loc, inApp, email,
      extraPayload: { announcementId: r.announcement_id } }).catch(e => ({ saved: 0, error: e?.message }))));
    missed += done.filter(x => !x?.saved).length;
  }
  return { error: null, sentTo: rows.length, missed };
}

export async function stopManagerMessage(id) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { data, error } = await supabase.rpc('time_off_stop_manager_message', { p_id: id });
  if (error) return { error: friendly(error) };
  return { error: data === true ? null : 'That message was already stopped.' };
}

// Settings > Teams switch. Its own write, same reason as setTimeOffLeadersCanDecide: an old open policies form can't flip it.
export async function setTimeOffGmMessages(on) {
  if (!supabase) return { error: 'Supabase not configured' };
  const { data, error } = await supabase.from('time_off_policies')
    .update({ gm_messages: !!on, updated_at: new Date().toISOString() }).eq('id', 1).select('gm_messages');
  if (error) return { error: error.message };
  if (!Array.isArray(data) || !data.length) return { error: 'Nothing was changed. Only a Time Off admin can change this setting.' };
  await writeTimeOffAuditLog({ action: 'policy.edit', targetType: 'time_off_policies', targetId: '1', before: { gmMessages: !on }, after: { gmMessages: !!on } });
  return { error: null };
}
