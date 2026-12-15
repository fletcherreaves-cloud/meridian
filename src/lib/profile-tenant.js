// @ts-nocheck
// Tenant adoption for admin-approved sign-ups (v6.162, security finding -- see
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
//    locked out (tenant NULL) -- never the reverse (a tenant with an unassigned role);
//  * an admin whose own tenant is NULL adopts nobody (no guessing a tenant);
//  * success is never claimed while the person is still tenant-less: the first write must touch a
//    row, and the tenant is RE-READ after adoption (a write RLS silently filtered to 0 rows would
//    otherwise look like success -- `error` is null for a zero-row update).
// The client is injected so the helper is testable without the Supabase bundle.

export const TENANT_ADOPT_FAIL_NOTE =
  'Saved, but this person still has no tenant, so they stay locked out until it is set: ';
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
    // Nothing to give. Fine if they already have one; otherwise they stay locked out and the admin must be told.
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
//    `tenantError` = the update landed but the person still has no tenant (they stay locked out).
export async function updateProfileAsAdmin(client, personId, patch) {
  const { data, error } = await client.from('profiles').update(patch).eq('id', personId).select('id');
  if (error) return { error, tenantError: null };
  if (!Array.isArray(data) || data.length === 0) {
    return { error: { message: 'No profile row was updated (the person was not found, or you are not allowed to change them).' }, tenantError: null };
  }
  const t = await adoptNullTenant(client, personId);
  return { error: null, tenantError: t.error || null, adopted: !!t.adopted };
}

// ── An invite for an email that ALREADY has a profile ────────────────────────────────────────
// handle_new_user() consumes pending_invites only when the auth user is CREATED. For an existing account the staged row would
// sit there forever while the UI said "locked in". So every invite surface asks this first and, when the person already
// exists, applies role/stores/position tag to the real profile (and adopts the tenant) instead of staging.
export async function findProfileIdByEmail(client, email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  // A lookup that cannot run (offline, test double) is "no known profile": the invite then stages exactly as it always did.
  try {
    const { data, error } = await client.from('profiles').select('id').eq('email', e).maybeSingle();
    if (error) return null;
    return data?.id || null;
  } catch { return null; }
}

// -> { existing:false } | { existing:true, id, error, tenantError, note }
export async function applyInviteToExistingProfile(client, email, { role, accessibleLocs, positionTag } = {}) {
  const id = await findProfileIdByEmail(client, email);
  if (!id) return { existing: false };
  const patch = {};
  if (role !== undefined) patch.role = role;
  if (accessibleLocs !== undefined) patch.accessible_locs = (accessibleLocs && accessibleLocs.length) ? accessibleLocs : null;
  if (positionTag !== undefined) patch.position_tag = positionTag || null;
  let res;
  if (Object.keys(patch).length) res = await updateProfileAsAdmin(client, id, patch);
  else { const t = await adoptNullTenant(client, id); res = { error: null, tenantError: t.error || null }; }
  return {
    existing: true, id, error: res.error, tenantError: res.tenantError,
    note: 'This person already has an account, so the role, stores and position tag were applied to it directly (a staged invite is only ever read when an account is first created).',
  };
}
