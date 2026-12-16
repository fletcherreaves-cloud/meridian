// @ts-nocheck
// Tenant adoption for admin-approved sign-ups (v6.166, security finding -- see
// memory/plan-panel-bundles-2026-12-15.md "Owner-facing security finding").
//
// An UNINVITED sign-up is meant to land with profiles.tenant_id NULL (DB trigger change applied by
// the coordinator AFTER this code is on main), so every `tenant_id = current_tenant_id()` policy
// fails closed for them. The tenant is set only when an admin approves/assigns the person -- that is
// every place an admin gives a person a role, stores, a Time Off grant or an access override. Those
// writes call updateProfileAsAdmin()/adoptNullTenant() below, which set a still-NULL tenant_id to the
// ACTING ADMIN'S OWN tenant (read from their own profile row -- never a hardcoded UUID).
//
// Safety properties, each pinned by src/__tests__/dispatch-null-tenant-adoption-2026-12-16.test.js:
//  * the adopting UPDATE carries `.is('tenant_id', null)`, so a person who already has a tenant is
//    never touched, even if the caller's picture of them is stale;
//  * the role/stores write goes FIRST. If the adoption then fails the person simply stays
//    without a tenant -- an empty, unusable account on the built-in roles (they can sign in but every tenant-scoped read returns
//    nothing) -- never the reverse (a tenant with an unassigned role);
//  * an admin whose own tenant is NULL adopts nobody (no guessing a tenant);
//  * success is never claimed while the person is still tenant-less: the first write must touch a
//    row, and the tenant is RE-READ after adoption (a write RLS silently filtered to 0 rows would
//    otherwise look like success -- `error` is null for a zero-row update).
// The client is injected so the helper is testable without the Supabase bundle.

import { UNASSIGNED_SIGNUP_ROLE } from '../app/panel-registry.js';   // the dependency-free leaf that defines the sign-up role id
export const TENANT_ADOPT_FAIL_NOTE =
  'Saved, but this person still has no tenant, so their account stays empty (they can sign in, but nothing tenant-scoped loads for them, and they run on the built-in roles) until it is set: ';
export const tenantNote = (res) => (res && res.tenantError ? ' ' + TENANT_ADOPT_FAIL_NOTE + res.tenantError : '');

export async function loadActingAdminTenantId(client) {
  try {
    const { data: auth } = await client.auth.getUser();
    const uid = auth?.user?.id;
    if (!uid) return null;
    const { data, error } = await client.from('profiles').select('tenant_id').eq('id', uid).maybeSingle();
    if (error) return null;
    return data?.tenant_id || null;
  } catch { return null; }
}

// -> { tenantId, error }  (tenantId null = the row exists and has no tenant; error = could not read it)
async function readTenantId(client, personId) {
  const { data, error } = await client.from('profiles').select('tenant_id').eq('id', personId).maybeSingle();
  if (error) return { tenantId: null, error: error.message };
  if (!data) return { tenantId: null, error: 'profile not readable' };
  return { tenantId: data.tenant_id || null, error: null };
}

// Give a still-tenant-less person the acting admin's tenant. -> { adopted, tenantId, skipped?, error? }
// `error` is set whenever the person is STILL tenant-less when this returns.
export async function adoptNullTenant(client, personId) {
  try { return await _adopt(client, personId); }
  catch (e) { return { adopted: false, error: 'tenant check failed: ' + (e?.message || e) }; }
}
async function _adopt(client, personId) {
  if (!client || !personId) return { adopted: false, skipped: 'no-target', error: 'no person to set a tenant for' };
  const adminTenant = await loadActingAdminTenantId(client);
  if (!adminTenant) {
    // Nothing to give. Fine if they already have one; otherwise their account stays empty (no tenant-scoped data loads) and the admin must be told.
    const cur = await readTenantId(client, personId);
    if (cur.tenantId) return { adopted: false, tenantId: cur.tenantId, skipped: 'already-has-tenant' };
    return { adopted: false, skipped: 'no-admin-tenant', error: 'your own account has no tenant to give them (or it could not be read)' };
  }
  const { data: wrote, error } = await client.from('profiles')
    .update({ tenant_id: adminTenant }).eq('id', personId).is('tenant_id', null).select('id');
  if (error) return { adopted: false, error: error.message };
  // Verify by reading it back: zero rows updated is NOT an error to PostgREST, and neither is an RLS-filtered write.
  const after = await readTenantId(client, personId);
  if (after.error) return { adopted: false, error: 'could not confirm the tenant was set (' + after.error + ')' };
  if (!after.tenantId) return { adopted: false, error: 'the tenant is still empty after the update (the write was not permitted?)' };
  return { adopted: Array.isArray(wrote) && wrote.length > 0, tenantId: after.tenantId };
}

// The one entry point every admin role/stores write goes through.
// -> { error, tenantError, adopted }  `error` = the real update failed OR matched no row (same shape callers already read);
//    `tenantError` = the update landed but the person still has no tenant (their account stays empty until it is set).
export async function updateProfileAsAdmin(client, personId, patch) {
  // Never rejects: every caller is an onClick/async handler with no catch of its own, and a thrown error there is an unhandled
  // rejection (which fails CI and, in the app, silently drops the "Could not save" message the admin needs to see).
  try {
    const { data, error } = await client.from('profiles').update(patch).eq('id', personId).select('id');
    if (error) return { error, tenantError: null };
    if (!Array.isArray(data) || data.length === 0) {
      return { error: { message: 'No profile row was updated (the person was not found, or you are not allowed to change them).' }, tenantError: null };
    }
  } catch (e) {
    return { error: { message: 'Could not save: ' + (e?.message || e) }, tenantError: null };
  }
  const t = await adoptNullTenant(client, personId);
  return { error: null, tenantError: t.error || null, adopted: !!t.adopted };
}

// ── An invite for an email that ALREADY has a profile ────────────────────────────────────────
// handle_new_user() consumes pending_invites only when the auth user is CREATED. For an existing account the staged row would
// sit there forever while the UI said "locked in". So every invite surface asks this first and, when the person already
// exists, applies role/stores/position tag to the real profile (and adopts the tenant) instead of staging.
// -> { id, role, accessible_locs } of the profile with this email, or null. A lookup that cannot run (offline, test double) is
// "no known profile": the invite then stages exactly as it always did.
export async function findProfileByEmail(client, email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  try {
    const { data, error } = await client.from('profiles').select('id, role, accessible_locs').eq('email', e).maybeSingle();
    if (error || !data?.id) return null;
    return { id: data.id, role: data.role ?? null, accessible_locs: data.accessible_locs ?? null };
  } catch { return null; }
}
export async function findProfileIdByEmail(client, email) {
  return (await findProfileByEmail(client, email))?.id || null;
}

// The acting login's own profile role, or null when it cannot be read. Only `admin` can read a tenant-less profile
// (profiles_select_own = own row OR get_my_role()='admin'; the profiles write policy is admin-only too), so for any other
// role "no profile found" can simply mean "a profile exists that you cannot see".
export async function loadActingRole(client) {
  try {
    const { data: auth } = await client.auth.getUser();
    const uid = auth?.user?.id;
    if (!uid) return { uid: null, role: null };
    const { data } = await client.from('profiles').select('role').eq('id', uid).maybeSingle();
    return { uid, role: data?.role ?? null };
  } catch { return { uid: null, role: null }; }
}

export const LIMITED_VIEW_NOTE =
  'Staged for their first sign-in. If this person already has an account, your login cannot see or change it -- a full admin has to apply their role and stores.';

const sameLocList = (a, b) => {
  const na = (a && a.length) ? [...a].map(String).sort() : null, nb = (b && b.length) ? [...b].map(String).sort() : null;
  if (!na || !nb) return !na && !nb;
  return na.length === nb.length && na.every((v, i) => v === nb[i]);
};

// -> { existing:false, limitedViewNote? } | { existing:true, id, error, tenantError, note }
// An already-ASSIGNED person (role other than the sign-up role) is never silently overwritten: a change to their role or stores
// needs `confirmOverwrite(summary)` to return true (default: window.confirm; no confirm available = declined), and an admin can
// never change their OWN role this way (re-adding yourself with the wizard's default role would demote you).
export async function applyInviteToExistingProfile(client, email, { role, accessibleLocs, positionTag, confirmOverwrite } = {}) {
  const found = await findProfileByEmail(client, email);
  if (!found) {
    const me = await loadActingRole(client);
    return { existing: false, limitedViewNote: (me.role && me.role !== 'admin') ? LIMITED_VIEW_NOTE : null };
  }
  const id = found.id;
  const patch = {};
  if (role !== undefined) patch.role = role;
  if (accessibleLocs !== undefined) patch.accessible_locs = (accessibleLocs && accessibleLocs.length) ? accessibleLocs : null;
  if (positionTag !== undefined) patch.position_tag = positionTag || null;
  const roleChanges = patch.role !== undefined && patch.role !== found.role;
  const locsChange = patch.accessible_locs !== undefined && !sameLocList(patch.accessible_locs, found.accessible_locs);
  if (found.role && found.role !== UNASSIGNED_SIGNUP_ROLE && (roleChanges || locsChange)) {
    const me = await loadActingRole(client);
    if (me.uid && me.uid === id && roleChanges) {
      return { existing: true, id, error: { message: 'You cannot change your own role from an invite. Ask another admin.' }, tenantError: null };
    }
    const summary = `${email} already has an account (role: ${found.role}). Applying this will change ` +
      [roleChanges ? `their role to ${patch.role}` : null, locsChange ? 'their stores' : null].filter(Boolean).join(' and ') + '. Continue?';
    const ask = confirmOverwrite || ((m) => (typeof window !== 'undefined' && typeof window.confirm === 'function') ? window.confirm(m) : false);
    if (!ask(summary)) {
      return { existing: true, id, error: { message: 'Cancelled -- this person already has an account and you did not confirm changing it' }, tenantError: null, declined: true };
    }
  }
  let res;
  if (Object.keys(patch).length) res = await updateProfileAsAdmin(client, id, patch);
  else { const t = await adoptNullTenant(client, id); res = { error: null, tenantError: t.error || null }; }
  return {
    existing: true, id, error: res.error, tenantError: res.tenantError,
    note: 'This person already has an account, so the role, stores and position tag were applied to it directly (a staged invite is only ever read when an account is first created).',
  };
}
