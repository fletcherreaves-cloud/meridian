// @ts-nocheck
// Decision logic for invite-ensure-user -- plain, Deno/Node-agnostic JS so index.ts (Deno, at runtime) and its Vitest
// tests import the SAME code (same pattern as sage-chat/scope.js).
//
// WHY THIS FUNCTION EXISTS (owner ask 2026-12-16: "Build server-side invites so open sign-up can be switched off"):
// with open sign-up ON, any email can create an account by itself (signInWithOtp creates the auth user). Turning
// Supabase's "Allow new users to sign up" OFF stops that -- but it also stops the invite flow, because the admin's
// browser creates the invitee's account through that same signInWithOtp call. So account creation for an invitee moves
// here: a server-side step that creates the auth user ONLY for an email an admin has already staged in pending_invites.
// The browser then sends the magic link with shouldCreateUser:false (works for existing accounts even with sign-up off).
//
// Failure direction, everywhere: CLOSED. No staged invite, unrecognised caller, or any lookup error -> nothing is created.

export const INVITE_CALLER_ROLES = ['admin', 'owner'];

export function normEmail(v) {
  const e = String(v == null ? '' : v).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

// Who may ask for an account to be created: profile role admin/owner, or a Time Off admin (the same authority tier the
// Time Off invite modals already assume). `myProfile` / `adminRows` come from service-role reads in index.ts.
export function isInviteCaller(myProfile, adminRows) {
  if (!myProfile || !myProfile.id) return false;
  if (INVITE_CALLER_ROLES.includes(myProfile.role)) return true;
  return (adminRows || []).some(a => a && a.person_id === myProfile.id);
}

// An account is created only when an UN-CONSUMED staged invite exists for that exact email. A caller (even a legitimate
// admin) therefore cannot use this to mint arbitrary accounts -- the invite row, with its role/stores, comes first.
export function hasStagedInvite(rows, email) {
  const want = normEmail(email);
  if (!want) return false;
  return (rows || []).some(r => r && String(r.email || '').trim().toLowerCase() === want && !r.consumed_at);
}

// Pure planner: what should the function do for this request?
//   'reject_bad_email' | 'forbidden' | 'exists' (account already there -- nothing to create) | 'no_staged_invite' | 'create'
export function planInvite({ email, caller, adminRows, existingUser, stagedRows }) {
  const e = normEmail(email);
  if (!e) return { action: 'reject_bad_email' };
  if (!isInviteCaller(caller, adminRows)) return { action: 'forbidden' };
  if (existingUser) return { action: 'exists', email: e };
  if (!hasStagedInvite(stagedRows, e)) return { action: 'no_staged_invite', email: e };
  return { action: 'create', email: e };
}

// Time Off-only restriction, written server-side at invite time (B2).  ONE sentinel row in panel_access_overrides (panel_id is free
// text, so no schema change): src/engine/permissions.js's canSeePanel treats it as "Time Off only, whatever else exists".  Kept in step
// with TIMEOFF_ONLY_SENTINEL there (a test pins both).  `tenantId` is the CALLER's: the table's set_tenant_id trigger resolves it from
// auth.uid(), which a service-role insert does not have.
export const TIMEOFF_ONLY_SENTINEL = '__timeoff_only__';
export function wantsTimeOffOnly(body) { return body && body.access_type === 'timeoff_only'; }
export function timeOffOnlySentinelRow({ userId, callerId, tenantId }) {
  if (!userId) return null;
  return {
    scope_type: 'user', scope_id: userId, panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny',
    note: 'Time Off only (set at invite)', created_by: callerId || null, tenant_id: tenantId || null,
  };
}
// admin/owner can never be restricted (canSeePanel's level-1 bypass), so never write the row for them.
export function canRestrictRole(role) { return role !== 'admin' && role !== 'owner'; }
