// @ts-nocheck
// Send an invite sign-in link WITHOUT relying on open sign-up (owner ask 2026-12-16: "Build server-side invites so open
// sign-up can be switched off").
//
// Before: the admin's browser called supabase.auth.signInWithOtp({email}) -- which both CREATED the invitee's account and
// emailed the link. That only works while Supabase's "Allow new users to sign up" is ON, i.e. while ANY email can create
// an account for itself.
// Now:   1. the invite-ensure-user Edge Function creates the account server-side, and only for an email that already has
//           a staged pending_invites row (no email is sent by it);
//        2. THIS file then sends the magic link with shouldCreateUser:false, which works for an existing account whether
//           sign-up is on or off.
// handle_new_user() fires on the server-side create exactly as it did on the OTP-created one, so the staged role / stores /
// position tag are still applied atomically.
//
// Return shape matches signInWithOtp's: { error } where error is null or { message }. A caller swaps one line.
//
// Deploy-order safety: if the function is not deployed yet (HTTP 404) the old single call runs -- same behaviour as before,
// which is correct while sign-up is still open. Any OTHER failure (403 forbidden, 409 no staged invite, 5xx, network) is
// returned as an error and nothing is sent: a guard that fails must never silently fall through to the unguarded path.

import { blockedByPreview, PREVIEW_BLOCKED_MESSAGE } from './preview-guard.js';

// `accessType: 'timeoff_only'` asks the server to write the Time Off-only restriction BEFORE any sign-in link exists (invite-ensure-user
// writes the sentinel override row with the service role), so a first sign-in can never land before the restriction does.
export async function sendInviteLink(supabase, email, { redirectTo, name, accessType } = {}) {
  if (blockedByPreview('sendInviteLink')) return { error: { message: PREVIEW_BLOCKED_MESSAGE } };
  const addr = String(email || '').trim();
  if (!supabase || !addr) return { error: { message: 'No email to invite' } };

  let session = null;
  try { session = (await supabase.auth.getSession())?.data?.session || null; } catch { /* handled below */ }
  const sbUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_URL) || '';
  if (!session?.access_token || !sbUrl) return { error: { message: 'Not signed in' } };

  let res;
  try {
    res = await fetch(`${sbUrl}/functions/v1/invite-ensure-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ email: addr, name: name || undefined, access_type: accessType === 'timeoff_only' ? 'timeoff_only' : undefined }),
    });
  } catch (e) {
    return { error: { message: 'Could not reach the invite service (' + (e?.message || 'network error') + ') -- nothing was sent' } };
  }

  if (res.status === 404) {
    // Function not deployed in this project yet: the previous behaviour, unchanged (needs open sign-up to create the account).
    return supabase.auth.signInWithOtp({
      email: addr, options: { emailRedirectTo: redirectTo, data: name ? { name } : undefined },
    });
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json())?.error || ''; } catch { /* no body */ }
    return { error: { message: msg || `Invite service refused (${res.status}) -- nothing was sent` } };
  }

  return supabase.auth.signInWithOtp({
    email: addr, options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
  });
}
