// @ts-nocheck
// Sends a staged invite exactly as staged (owner, 2026-12-19: "as simple as humanly possible", send from the Users
// panel, one person or a whole wave by group/patch/store). One code path for Bulk Import's send-in-waves and the
// Users panel, so both behave the same:
//   1. sendInviteLink -> the invite-ensure-user service creates the account from the staged invite (handle_new_user
//      applies the staged role, stores, home store and allotments) and, for Time Off only, writes the lock server-side.
//   2. markPendingInviteSent -> invited_at, so a reload can't make it look un-sent.
//   3. Time Off only: the panel-hiding rows the lock relies on in the app (buildTimeOffOnlyOverrideRows).
// Never changes the staged role or stores, unlike the per-row roster Invite.
import { sendInviteLink } from './invite-send.js';
import { markPendingInviteSent, savePanelAccessOverridesBatch } from './supabase.js';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';
import { tenantNote } from './profile-tenant.js';

export function inviteRedirectTo() {
  if (typeof window === 'undefined') return undefined;
  return window.location.origin + (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
}

const wait = ms => new Promise(r => setTimeout(r, ms));

// invite: { email, accessType, stagedName? }. Returns { ok, msg }.
export async function sendStagedInvite(supabase, invite, { name, note = 'Invited from Time Off, Time Off only', pauseMs = 1500 } = {}) {
  const email = String(invite?.email || '').trim().toLowerCase();
  if (!email) return { ok: false, msg: 'No email on this invite.' };
  const timeOffOnly = invite.accessType === 'timeoff_only';
  const { error } = await sendInviteLink(supabase, email, { redirectTo: inviteRedirectTo(), name: name || invite.stagedName || undefined, accessType: timeOffOnly ? 'timeoff_only' : undefined });
  if (error) return { ok: false, msg: 'Could not send: ' + error.message };
  await markPendingInviteSent(email);
  let msg = 'Sign-in link sent.';
  if (timeOffOnly) {
    if (pauseMs) await wait(pauseMs);
    const { data: prof } = await supabase.from('profiles').select('id').eq('email', email).maybeSingle();
    if (prof?.id) {
      const res = await savePanelAccessOverridesBatch(supabase, buildTimeOffOnlyOverrideRows(prof.id, { note }));
      msg += res.error ? ` Time Off only lockdown could not be saved (${res.error}).` : ' Time Off only lockdown applied.' + tenantNote(res);
    } else {
      msg += ' Their account hasn’t shown up yet; the server-side Time Off only lock is already in place.';
    }
  }
  return { ok: true, msg };
}

// Sends a wave one at a time (the sign-in email service rate-limits bursts), reporting progress.
export async function sendStagedInvites(supabase, invites, { onProgress, ...opts } = {}) {
  const results = {};
  let sent = 0, failed = 0;
  for (let i = 0; i < invites.length; i++) {
    const inv = invites[i];
    const r = await sendStagedInvite(supabase, inv, opts);
    results[String(inv.email || '').toLowerCase()] = r;
    r.ok ? sent++ : failed++;
    onProgress && onProgress({ done: i + 1, total: invites.length, sent, failed });
  }
  return { results, sent, failed };
}
