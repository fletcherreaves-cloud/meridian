// supabase/functions/time-off-last-logins/index.ts — serves each user's auth.users.
// last_sign_in_at for the Time Off panel's "Users & Balances" admin tab (backlog item bl-20,
// 2026-12-07). Needed because auth.users is never reachable from a normal client query — no RLS
// path exists to it — so only a service-role-backed read can see last_sign_in_at at all.
//
// Deploy:  supabase functions deploy time-off-last-logins
// Secrets (same store every other function here already reads from):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//
// Body: {} (no input accepted or required — this always returns every user's last login; the
//   caller-side admin gate below, not a request parameter, controls who can see it.)
// Response: { lastLogins: { [profileId]: isoStringOrNull } } — id + last_sign_in_at ONLY. Never
//   email/phone/or any other auth.users field through this endpoint (CLAUDE.md's PII-handling
//   discipline applies even though last_sign_in_at itself isn't on the sensitive-field list).
//
// Flow — same manual-JWT-verification shape supabase/functions/trigger-dar-sync/index.ts and
// supabase/functions/send-push/index.ts already use (read those two first if touching this):
//  1. Verify the caller has a real signed-in session via their forwarded Authorization bearer
//     JWT, checked against the anon-key client's /auth/v1/user — same pattern both files above
//     use, not supabase-js's own client-side session object (which the caller could forge).
//  2. Gate: only a real Time Off admin may call this — the caller's own profiles.role
//     (admin/owner) OR their presence in time_off_admins. This mirrors EXACTLY the admin-check
//     logic src/views/time-off.js's TimeOffPanel.loadAll() already uses (and which
//     src/lib/supabase.js's loadTimeOffAdmins feeds):
//       myProfile.role === 'admin' || myProfile.role === 'owner'
//         || adminRows.some(a => a.personId === myProfile.id)
//     A non-admin caller gets a 403, not data.
//  3. Service-role client: auth.admin.listUsers(), paginated — this app has well under a
//     thousand users today, but never assume a single page holds everyone.
//
// ⚠️ NOT independently deploy-verified this session (no `supabase` CLI access in this sandbox —
// every prior edge-function dispatch in this repo's memory/ notes records the same limitation).
// See the PR body for the exact deploy command the owner needs to run.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // Step 1 — verify a real signed-in session (see header comment).
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401);
  const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: auth },
  });
  if (!userResp.ok) return json({ error: 'Unauthorized' }, 401);
  let callerId: string | null = null;
  try { callerId = (await userResp.json())?.id ?? null; } catch { /* leaves callerId null */ }
  if (!callerId) return json({ error: 'Unauthorized' }, 401);

  // Step 2 — Time Off admin gate (see header comment for the exact mirrored logic). Both reads
  // use the service-role client since this caller's own RLS-scoped session has no guaranteed
  // read path to time_off_admins for a row that isn't their own.
  const svc = createClient(SUPABASE_URL, SERVICE_KEY);
  const [{ data: myProfile }, { data: adminRows }] = await Promise.all([
    svc.from('profiles').select('id, role').eq('id', callerId).maybeSingle(),
    svc.from('time_off_admins').select('person_id'),
  ]);
  const isTimeOffAdmin = !!myProfile && (
    myProfile.role === 'admin' || myProfile.role === 'owner'
    || (adminRows || []).some((a: any) => a.person_id === myProfile.id)
  );
  if (!isTimeOffAdmin) return json({ error: 'Forbidden' }, 403);

  // Step 3 — the privileged read. Paginated defensively; well under a thousand users today but
  // never assume listUsers() hands back everyone in one page.
  const lastLogins: Record<string, string | null> = {};
  const perPage = 200;
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage });
    if (error) {
      console.error('[time-off-last-logins] listUsers error:', error.message);
      return json({ error: 'Failed to read users' }, 502);
    }
    const users = data?.users || [];
    for (const u of users) lastLogins[u.id] = u.last_sign_in_at ?? null;
    if (users.length < perPage) break;
  }

  return json({ lastLogins });
});
