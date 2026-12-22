// supabase/functions/invite-fix-email/index.ts -- "Fix email" for an invitee whose account exists but who has NEVER
// signed in (Time Off communication console, 2026-12-22). The browser cannot do this itself: the account's login email
// lives in auth.users, which only the service role can change. See ./plan.js for the exact safety line (never-signed-in
// only, super admins only, admin/owner accounts untouched); everything that decides is there and unit-tested.
//
// What a successful call changes, in order:
//   1. auth.users email (admin update, confirmed -- no confirmation email goes out; the fresh invite does that job);
//   2. profiles.email;
//   3. the pending_invites row moves to the new address with invited_at and the reminder cycle cleared, so the browser's
//      follow-up send (sendStagedInvite) starts a clean invite + reminder cycle at the new address;
//   4. approval-routing rules that named the old address (approver_email / person_email);
//   5. a time_off_audit_log row (before/after email, who did it).
// The browser then sends the invite to the new address through the normal path (invite-ensure-user sees the account
// exists and lets the link go). This function never sends an email.
//
// Deploy:  supabase functions deploy invite-fix-email --no-verify-jwt
//   (--no-verify-jwt: the caller's JWT is verified manually below, same as invite-ensure-user / time-off-last-logins.)
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (already present for every function).
// Body: { oldEmail, newEmail }   Response: { ok: true, inviteMoved, rulesMoved } | { error }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { planFixEmail, PLAN_MESSAGES, normEmail } from './plan.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
  const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: auth } });
  if (!userResp.ok) return json({ error: 'Unauthorized' }, 401);
  let callerId: string | null = null;
  try { callerId = (await userResp.json())?.id ?? null; } catch { /* stays null */ }
  if (!callerId) return json({ error: 'Unauthorized' }, 401);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const from = normEmail(body?.oldEmail), to = normEmail(body?.newEmail);

  const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: caller }, { data: adminRows }, { data: targetRows }, { data: takenProfiles }, { data: takenInvites }] = await Promise.all([
    svc.from('profiles').select('id, role').eq('id', callerId).maybeSingle(),
    svc.from('time_off_admins').select('person_id, super_admin'),
    from ? svc.from('profiles').select('id, email, role').ilike('email', likeEscape(from)).limit(2) : Promise.resolve({ data: [] }),
    to ? svc.from('profiles').select('id').ilike('email', likeEscape(to)).limit(1) : Promise.resolve({ data: [] }),
    to ? svc.from('pending_invites').select('email').ilike('email', likeEscape(to)).limit(1) : Promise.resolve({ data: [] }),
  ]);
  const profile = (targetRows || []).length === 1 ? targetRows![0] : null;
  let authUser = null;
  if (profile) {
    const { data: au } = await svc.auth.admin.getUserById(profile.id);
    authUser = au?.user ? { id: au.user.id, last_sign_in_at: au.user.last_sign_in_at || null } : null;
  }
  const plan = planFixEmail({
    caller, adminRows, oldEmail: from, newEmail: to, target: { profile, authUser },
    newEmailTaken: (takenProfiles || []).length > 0 || (takenInvites || []).some((r: any) => normEmail(r.email) !== from),
  });
  if (plan.action !== 'change') {
    const [msg, code] = PLAN_MESSAGES[plan.action] || ['Bad request', 400];
    return json({ error: msg, reason: plan.action }, code as number);
  }

  const { error: authErr } = await svc.auth.admin.updateUserById(plan.userId, { email: plan.to, email_confirm: true });
  if (authErr) {
    console.error('[invite-fix-email] auth update failed:', authErr.message);
    return json({ error: 'Could not change the account email; nothing was changed.' }, 502);
  }
  const warnings: string[] = [];
  const { error: pErr } = await svc.from('profiles').update({ email: plan.to }).eq('id', plan.userId);
  if (pErr) warnings.push('profile email: ' + pErr.message);
  const { data: moved, error: iErr } = await svc.from('pending_invites')
    .update({ email: plan.to, invited_at: null, reminder_anchor: null, reminder_offsets_sent: [], last_reminder_at: null })
    .ilike('email', likeEscape(plan.from)).select('email');
  if (iErr) warnings.push('staged invite: ' + iErr.message);
  let rulesMoved = 0;
  for (const col of ['approver_email', 'person_email']) {
    const { data, error } = await svc.from('time_off_approval_routing').update({ [col]: plan.to }).ilike(col, likeEscape(plan.from)).select('id');
    if (error) warnings.push(`approval rules (${col}): ${error.message}`);
    rulesMoved += (data || []).length;
  }
  await svc.from('time_off_audit_log').insert({
    actor_id: callerId, action: 'invite.fix_email', target_type: 'profiles', target_id: plan.userId,
    before_data: { email: plan.from }, after_data: { email: plan.to, rulesMoved },
  });
  if (warnings.length) console.warn('[invite-fix-email] partial:', warnings.join('; '));
  return json({ ok: true, inviteMoved: (moved || []).length, rulesMoved, warnings });
});
