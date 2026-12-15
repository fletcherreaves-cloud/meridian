// @ts-nocheck
// Tenant adoption for admin-approved sign-ups (v6.162, security finding -- see
// memory/plan-panel-bundles-2026-12-15.md "Owner-facing security finding").
//
// An UNINVITED sign-up is meant to land with profiles.tenant_id NULL (DB trigger change applied by
// the coordinator AFTER this code is on main), so every `tenant_id = current_tenant_id()` policy
// fails closed for them. The tenant is set only when an admin approves/assigns the person -- that is
// every place an admin writes a person's role or stores. Those writes call updateProfileAsAdmin()
// below, which does the real update and then, for a person whose tenant_id is still NULL, sets it
// to the ACTING ADMIN'S OWN tenant (read from their own profile row -- never a hardcoded UUID).
//
// Safety properties, each pinned by src/__tests__/dispatch-null-tenant-adoption-2026-12-16.test.js:
//  * the adopting UPDATE carries `.is('tenant_id', null)`, so a person who already has a tenant is
//    never touched, even if the caller's picture of them is stale;
//  * the role/stores write goes FIRST. If the adoption then fails the person simply stays
//    locked out (tenant NULL) -- never the reverse (a tenant with an unassigned role);
//  * an admin whose own tenant is NULL adopts nobody (no guessing a tenant).
// The client is injected so the helper is testable without the Supabase bundle.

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

// -> { adopted: boolean, skipped?: string, error?: string }
export async function adoptNullTenant(client, personId) {
  if (!client || !personId) return { adopted: false, skipped: 'no-target' };
  const tenantId = await loadActingAdminTenantId(client);
  if (!tenantId) return { adopted: false, skipped: 'no-admin-tenant' };
  const { data, error } = await client.from('profiles')
    .update({ tenant_id: tenantId }).eq('id', personId).is('tenant_id', null).select('id');
  if (error) return { adopted: false, error: error.message };
  return { adopted: Array.isArray(data) && data.length > 0 };
}

// The one entry point every admin role/stores write goes through.
// -> { error, tenantError }   `error` = the real update failed (same shape callers already read);
//    `tenantError` = the update landed but the tenant could not be set (person stays locked out).
export async function updateProfileAsAdmin(client, personId, patch) {
  const { error } = await client.from('profiles').update(patch).eq('id', personId);
  if (error) return { error, tenantError: null };
  const t = await adoptNullTenant(client, personId);
  return { error: null, tenantError: t.error || null, adopted: !!t.adopted };
}

export const TENANT_ADOPT_FAIL_NOTE =
  'Saved, but this person still has no tenant, so they stay locked out until it is set: ';
