// @ts-nocheck
// Supabase reads/writes for the Time Off staging import (2026-12-19). Kept out of src/lib/supabase.js on
// purpose: only the lazily-loaded Bulk Import chunk imports this, so none of it reaches the eager bundle.
// Every call runs as the signed-in admin through RLS (pending_invites and time_off_staged_approvers are
// admin/owner-only). Nothing here sends an email or creates an account. Emails are never logged.

// Is the DRAFT migration (supabase/schema-timeoff-staging-import-2026-12-19.sql) applied? A SELECT naming a
// missing column/table errors, so a HEAD probe tells us without reading any rows.
export async function probeStagingSchema(supabase) {
  if (!supabase) return { ready: false, missing: ['Supabase not configured'] };
  const missing = [];
  const a = await supabase.from('pending_invites').select('staged_hire_date, staged_job_title_code, staged_grant_source', { head: true }).limit(1);
  if (a.error) missing.push('pending_invites staged columns');
  const b = await supabase.from('time_off_staged_approvers').select('email', { head: true }).limit(1);
  if (b.error) missing.push('time_off_staged_approvers table');
  return { ready: missing.length === 0, missing };
}

// Writes ONE ready row's plan (engine/timeoff-staging.js's stagingPlanFor). Never touches a consumed
// pending_invites row: the row is re-read here, and the update itself is filtered on consumed_at IS NULL,
// so even a sign-up that lands between the read and the write leaves the consumed row alone.
// -> { invite: 'inserted'|'updated'|'consumed'|'not_staged', chain: n, error }
export async function writeStagingPlan(supabase, plan, { createdBy = null } = {}) {
  const email = String(plan.email || '').trim().toLowerCase();
  if (!supabase || !email) return { error: 'No email.' };
  let invite = 'not_staged';
  if (plan.pendingRow) {
    const { data: ex, error: selErr } = await supabase.from('pending_invites').select('email, consumed_at').eq('email', email).maybeSingle();
    if (selErr) return { error: selErr.message };
    if (ex && ex.consumed_at) invite = 'consumed';
    else if (ex) {
      const { data, error } = await supabase.from('pending_invites').update(plan.pendingRow).eq('email', email).is('consumed_at', null).select('email');
      if (error) return { error: error.message };
      invite = (data || []).length ? 'updated' : 'consumed';
    } else {
      const { error } = await supabase.from('pending_invites').insert({ email, ...plan.pendingRow, created_by: createdBy || null });
      if (error) return { error: error.message };
      invite = 'inserted';
    }
  }
  // Approver chain mirrors the sheet: upsert the steps it names, remove the steps it no longer names.
  const now = new Date().toISOString();
  const steps = (plan.chain || []).map(c => ({ email, step_order: c.stepOrder, approver_email: String(c.approverEmail).toLowerCase(), created_by: createdBy || null, updated_at: now }));
  if (steps.length) {
    const { error } = await supabase.from('time_off_staged_approvers').upsert(steps, { onConflict: 'email,step_order' });
    if (error) return { invite, error: error.message };
  }
  const keep = steps.map(s => s.step_order);
  let del = supabase.from('time_off_staged_approvers').delete().eq('email', email);
  if (keep.length) del = del.not('step_order', 'in', `(${keep.join(',')})`);
  const { error: delErr } = await del;
  if (delErr) return { invite, chain: steps.length, error: delErr.message };
  return { invite, chain: steps.length, error: null };
}

export async function loadStagedApprovers(supabase) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('time_off_staged_approvers').select('email, step_order, approver_email').order('email').order('step_order');
  if (error) { console.warn('[time_off_staged_approvers] load error:', error.message); return []; }
  return (data || []).map(r => ({ email: r.email, stepOrder: r.step_order, approverEmail: r.approver_email }));
}

// Account list for the apply step -- read fresh (the panel's own profile list can be minutes old).
export async function loadProfilesForRouting(supabase) {
  if (!supabase) return [];
  const { data, error } = await supabase.from('profiles').select('id, email, merged_into, disabled_at');
  if (error) { console.warn('[profiles] load error (staged routing):', error.message); return []; }
  return data || [];
}
