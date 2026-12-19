// supabase/functions/invite-ensure-user/index.ts -- server-side account creation for INVITED users only
// (owner ask 2026-12-16: "Build server-side invites so open sign-up can be switched off").
//
// Why: see gate.js's header. With Supabase "Allow new users to sign up" OFF, the browser's own
// signInWithOtp({shouldCreateUser:true}) can no longer create the invitee's account, so the admin's invite flow calls
// THIS function first, which creates the auth user (no email sent -- email_confirm:true, no invite mail), and the browser
// then sends the magic link with shouldCreateUser:false. handle_new_user() fires on this createUser exactly as it did on
// the OTP-created one, consuming the staged pending_invites row (role / stores / position tag) in the same transaction.
//
// Deploy:  supabase functions deploy invite-ensure-user --no-verify-jwt --project-ref "$SUPABASE_PROJECT_REF" --yes
//   (--no-verify-jwt: the caller's JWT is verified manually below, same as time-off-last-logins / trigger-dar-sync.)
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (all already present for every function here).
//
// Body:     { email: string, name?: string }
// Response: { ok: true, created: boolean, existed: boolean }  |  { error: string }
//   Optional body field `access_type: 'timeoff_only'`: before returning, writes the Time Off-only sentinel override row for the
//   (new or existing) account with the service role, so the restriction exists before any sign-in link does. A failure to write it
//   returns 502 and the browser sends nothing (retrying is safe: the write is an upsert).
//   This function NEVER sends an email. Sending the sign-in link stays the browser's signInWithOtp call.
//
// Gates, in order (all fail closed):
//   1. a real signed-in session (the forwarded bearer JWT checked against /auth/v1/user);
//   2. the caller is an admin/owner or a Time Off admin (gate.js isInviteCaller);
//   3. an UN-CONSUMED pending_invites row exists for that exact email -- or the account already exists (idempotent).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { planInvite, normEmail, wantsTimeOffOnly, timeOffOnlySentinelRow, canRestrictRole } from './gate.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// `_` and `%` are wildcards in ilike; an email may legitimately contain `_`.
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // 1 -- a real signed-in session.
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
  const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: auth } });
  if (!userResp.ok) return json({ error: 'Unauthorized' }, 401);
  let callerId: string | null = null;
  try { callerId = (await userResp.json())?.id ?? null; } catch { /* leaves null */ }
  if (!callerId) return json({ error: 'Unauthorized' }, 401);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const email = normEmail(body?.email);
  if (!email) return json({ error: 'A valid email is required' }, 400);
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : '';

  const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  // 2 + 3 -- lookups with the service role (the caller's RLS session has no guaranteed read path to these).
  const [{ data: caller, error: e1 }, { data: adminRows, error: e2 }, { data: stagedRows, error: e3 }, { data: existing, error: e4 }] = await Promise.all([
    svc.from('profiles').select('id, role, tenant_id').eq('id', callerId).maybeSingle(),
    svc.from('time_off_admins').select('person_id'),
    svc.from('pending_invites').select('email, consumed_at').ilike('email', likeEscape(email)),
    svc.from('profiles').select('id, email, role').ilike('email', likeEscape(email)),
  ]);
  if (e1 || e2 || e3 || e4) {
    console.error('[invite-ensure-user] lookup error:', e1?.message || e2?.message || e3?.message || e4?.message);
    return json({ error: 'Lookup failed' }, 502);
  }

  const plan = planInvite({ email, caller, adminRows, existingUser: (existing || []).some((p: any) => String(p?.email || '').trim().toLowerCase() === email), stagedRows });
  if (plan.action === 'forbidden') return json({ error: 'Forbidden' }, 403);
  const restrict = wantsTimeOffOnly(body);
  // Upsert on the table's unique (scope_type, scope_id, panel_id); idempotent, so a retry after a failure is safe.
  const writeSentinel = async (userId: string | null) => {
    const row = timeOffOnlySentinelRow({ userId, callerId, tenantId: (caller as any)?.tenant_id });
    if (!row) return false;
    const { error: oe } = await svc.from('panel_access_overrides').upsert(row, { onConflict: 'scope_type,scope_id,panel_id' });
    if (oe) console.error('[invite-ensure-user] sentinel write error:', oe.message);
    return !oe;
  };
  if (plan.action === 'exists') {
    if (restrict) {
      const prof = (existing || []).find((p: any) => String(p?.email || '').trim().toLowerCase() === email);
      if (prof && canRestrictRole(prof.role) && !(await writeSentinel(prof.id))) return json({ error: 'Could not save the Time Off only restriction -- nothing was sent' }, 502);
    }
    return json({ ok: true, created: false, existed: true });
  }
  if (plan.action === 'no_staged_invite') return json({ error: 'No staged invite for that email -- stage the role and stores first' }, 409);
  if (plan.action !== 'create') return json({ error: 'Bad request' }, 400);

  const { data: made, error } = await svc.auth.admin.createUser({
    email,
    email_confirm: true,                                  // account is usable by magic link; NO email is sent by this call
    user_metadata: name ? { name } : undefined,           // handle_new_user() reads raw_user_meta_data->>'name'
  });
  if (error) {
    // A race with a concurrent create (or an auth user with no profile row) reads as "already registered" -- that is fine.
    const already = (error as any).code === 'email_exists' || /already (been )?registered|already exists/i.test(error.message || '');
    if (already) {
      if (restrict) {
        const { data: again } = await svc.from('profiles').select('id, role').ilike('email', likeEscape(email)).maybeSingle();
        if (again && canRestrictRole(again.role) && !(await writeSentinel(again.id))) return json({ error: 'Could not save the Time Off only restriction -- nothing was sent' }, 502);
      }
      return json({ ok: true, created: false, existed: true });
    }
    console.error('[invite-ensure-user] createUser error:', error.message);
    return json({ error: 'Could not create the account' }, 502);
  }
  // The new account's profile row (handle_new_user) shares its id with the auth user. The restriction is written BEFORE returning,
  // so before the browser sends any link.
  if (restrict && !(await writeSentinel(made?.user?.id ?? null))) return json({ error: 'Account created but the Time Off only restriction could not be saved -- nothing was sent; try again' }, 502);
  return json({ ok: true, created: true, existed: false });
});
