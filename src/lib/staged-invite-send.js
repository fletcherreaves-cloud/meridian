// @ts-nocheck
// Sends a staged invite exactly as staged (owner, 2026-12-19: "as simple as humanly possible", send from the Users
// panel, one person or a whole wave by group/patch/store). One code path for Bulk Import's send-in-waves and the
// Users panel, so both behave the same:
//   1. sendInviteLink -> the invite-ensure-user service creates the account from the staged invite (handle_new_user
//      applies the staged role, stores, home store and allotments) and, for Time Off only, writes the lock server-side.
//   2. markPendingInviteSent -> invited_at, so a reload can't make it look un-sent.
//   3. Time Off only: the panel-hiding rows the lock relies on in the app (buildTimeOffOnlyOverrideRows).
//   4. Time Off Admin staged on the invite (grantAdmin / superAdmin, 2026-12-20): granted once the account exists.
//      handle_new_user does not apply grant_admin, so before this a person staged as a Time Off Admin from
//      "Invite from Employee Roster" or "+ Add User Manually" and sent from Users would have arrived without it.
// Never changes the staged role or stores, unlike the per-row roster Invite.
import { sendInviteLink } from './invite-send.js';
import { markPendingInviteSent, savePanelAccessOverridesBatch, grantTimeOffAdmin } from './supabase.js';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';
import { tenantNote } from './profile-tenant.js';

// Time Off only cannot hold for the Admin and Owner roles: the app and the database never restrict them. Such an invite is
// refused, so nobody expecting only Time Off opens the whole app (2026-12-28).
export function timeOffOnlyRoleProblem({ role, accessType } = {}) {
  if (accessType !== 'timeoff_only' || (role !== 'admin' && role !== 'owner')) return null;
  return role === 'owner'
    ? 'Not sent. The Owner role always opens the full app, so Time Off only would not hold. Change the role to VP and set the Position Tag to Owner, then send it.'
    : 'Not sent. The Admin role always opens the full app, so Time Off only would not hold. Pick another role; you can still grant Time Off Admin.';
}

export function inviteRedirectTo() {
  if (typeof window === 'undefined') return undefined;
  return window.location.origin + (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
}

const wait = ms => new Promise(r => setTimeout(r, ms));

// invite: { email, role, accessType, stagedName?, grantAdmin?, superAdmin? }. Returns { ok, msg }.
export async function sendStagedInvite(supabase, invite, { name, note = 'Invited from Time Off, Time Off only', pauseMs = 1500 } = {}) {
  const email = String(invite?.email || '').trim().toLowerCase();
  if (!email) return { ok: false, msg: 'No email on this invite.' };
  const roleProblem = timeOffOnlyRoleProblem(invite);
  if (roleProblem) return { ok: false, msg: roleProblem };
  const timeOffOnly = invite.accessType === 'timeoff_only';
  const { error } = await sendInviteLink(supabase, email, { redirectTo: inviteRedirectTo(), name: name || invite.stagedName || undefined, accessType: timeOffOnly ? 'timeoff_only' : undefined });
  if (error) return { ok: false, msg: 'Could not send: ' + error.message };
  await markPendingInviteSent(email);
  let msg = 'Sign-in link sent.';
  const grantAdmin = !!invite.grantAdmin;
  if (timeOffOnly || grantAdmin) {
    if (pauseMs) await wait(pauseMs);
    const { data: prof } = await supabase.from('profiles').select('id').eq('email', email).maybeSingle();
    if (prof?.id) {
      if (timeOffOnly) {
        const res = await savePanelAccessOverridesBatch(supabase, buildTimeOffOnlyOverrideRows(prof.id, { note }));
        msg += res.error ? ` Time Off only lockdown could not be saved (${res.error}).` : ' Time Off only lockdown applied.' + tenantNote(res);
      }
      if (grantAdmin) {
        const gr = await grantTimeOffAdmin({ personId: prof.id, superAdmin: !!invite.superAdmin });
        msg += gr.error ? ` Time Off Admin could not be granted (${gr.error}); grant it from their Users row.`
          : (invite.superAdmin ? ' Time Off Super Admin granted.' : ' Time Off Admin granted.') + tenantNote(gr);
      }
    } else {
      if (timeOffOnly) msg += ' Their account hasn’t shown up yet; the server-side Time Off only lock is already in place.';
      if (grantAdmin) msg += ' Grant Time Off Admin from their Users row once their account shows up.';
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
