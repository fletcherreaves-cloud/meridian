// supabase/functions/send-push/index.ts — client-callable per-user Web Push delivery
// (2026-12-07, Time Off push dispatch). Today's only real VAPID sender
// (scripts/lib/webpush-notify.mjs) is service-role + Node-`web-push`-only, built for scheduled
// GitHub Actions scripts — a live user action (approving/denying/submitting a Time Off request)
// runs in the browser, which has neither the service-role key nor that npm package. This is the
// missing client-callable entry point src/lib/supabase.js's notifyTimeOffEvent() now calls
// fire-and-forget after every personal Time Off notification insert.
//
// Deploy:  supabase functions deploy send-push
// Secrets (a SEPARATE store from the GitHub Actions secrets scripts/lib/webpush-notify.mjs reads
// under the same names — `supabase secrets set ...` is required even though the names match):
//   VITE_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   -- same VAPID keypair, see webpush-notify.mjs
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY  -- same as every other function here
//   MERIDIAN_APP_URL  -- optional, defaults to the production URL (see appUrl below)
//
// Body: { notificationId: '<app_notifications.id>' }
//
// Flow, and why each step is where it is:
//  1. Verify the caller has a real signed-in Supabase session (same manual-GoTrue-check pattern
//     supabase/functions/trigger-dar-sync/index.ts already uses) — an unauthenticated push-send
//     endpoint is a real abuse vector (CLAUDE.md's PII/credential-handling standing rules), so
//     this is not skipped even though step 2 would also fail closed on a bad token.
//  2. Read the notification row through an RLS-SCOPED client (the caller's own forwarded JWT +
//     the anon key, not service-role) — app_notifications' existing tenant RLS policy
//     (supabase/schema-app-notifications.sql) then confines this read to the caller's own tenant
//     for free: a notificationId from another tenant simply comes back as "not found," exactly
//     like any other cross-tenant read attempt, with no extra code needed here.
//  3. Resolving WHICH subscriptions to push to (another user's push_subscriptions row) and
//     reading the TARGET user's own saved push preference both need service-role —
//     user_settings is strictly own-row RLS (schema-multitenant-phase2-rls.sql: "Enforce own-row
//     only... isolating by tenant would let every user in a tenant read each other's settings"),
//     so the CALLER's own JWT could never read the recipient's prefs even inside the same
//     tenant. That is exactly why this preference check has to live here rather than in
//     notifyTimeOffEvent() itself — see that function's own header comment in src/lib/supabase.js.
//  4. Send via VAPID web-push (`npm:web-push`, Deno's npm-specifier support).
//
// ⚠️ NOT independently deploy-verified this session (no `supabase` CLI access in this sandbox,
// same limitation every other edge-function dispatch in this repo's memory/ notes records) —
// see memory/finding-timeoff-push-delivery-2026-12-07.md for exactly what was and wasn't checked.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import {
  resolveTargetUserIds, filterSubscriptionsByUserIds, usesPersonalPushPrefs,
  filterByPersonalPushPrefs, buildPushPayload,
} from './push-targets.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_PUBLIC = Deno.env.get('VITE_VAPID_PUBLIC_KEY');
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY');
const APP_URL = Deno.env.get('MERIDIAN_APP_URL') || 'https://meridianbi.vercel.app';
// Same VAPID subject scripts/lib/webpush-notify.mjs already uses — a push service may show this
// to a user/operator, so it stays identical across both senders rather than a second contact.
const VAPID_SUBJECT = 'mailto:fletcher.reaves@mcreaves.com';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let vapidConfigured = false;
function configureVapid(): boolean {
  if (vapidConfigured) return true;
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return false;
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  vapidConfigured = true;
  return true;
}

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

  let body: Record<string, unknown> = {};
  try { body = (await req.json()) ?? {}; } catch { /* no body — fall through to the validation below */ }
  const notificationId = String(body.notificationId || '');
  if (!UUID_RE.test(notificationId)) return json({ error: 'notificationId (uuid) is required' }, 400);

  if (!configureVapid()) {
    console.warn('[send-push] VITE_VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY not set on this function — skipping');
    return json({ delivered: 0, reason: 'VAPID not configured' }, 200);
  }

  // Step 2 — RLS-scoped read, confines this to the caller's own tenant (see header comment).
  const rls = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: auth } } });
  const { data: row } = await rls.from('app_notifications')
    .select('id,type,title,detail,loc,link,payload,notify_push,target_user_ids,target_roles')
    .eq('id', notificationId).maybeSingle();
  if (!row) return json({ delivered: 0, reason: 'not found' }, 200);
  if (!row.notify_push) return json({ delivered: 0, reason: 'not opted in' }, 200);

  // Step 3 — service-role for everything that needs to see across users (see header comment).
  const svc = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: subs, error: subsErr } = await svc.from('push_subscriptions').select('id,user_id,endpoint,p256dh,auth_key');
  if (subsErr) { console.warn('[send-push] push_subscriptions read error:', subsErr.message); return json({ delivered: 0, error: subsErr.message }, 200); }

  let eligibleUserIds: Set<string> | null = null;
  if (row.target_user_ids?.length) {
    eligibleUserIds = resolveTargetUserIds(row, null);
  } else if (row.target_roles?.length) {
    const { data: profiles } = await svc.from('profiles').select('id,role,accessible_locs');
    eligibleUserIds = resolveTargetUserIds(row, profiles || []);
  }
  // else: eligibleUserIds stays null -- broadcast, matches every pre-targeting producer.

  if (eligibleUserIds && usesPersonalPushPrefs(row)) {
    const ids = [...eligibleUserIds];
    const { data: prefRows } = await svc.from('user_settings').select('user_id,value')
      .eq('key', 'timeoff_notif_prefs').in('user_id', ids);
    const prefsByUserId = new Map((prefRows || []).map((r: any) => [r.user_id, r.value]));
    eligibleUserIds = filterByPersonalPushPrefs(eligibleUserIds, prefsByUserId);
  }

  const targets = filterSubscriptionsByUserIds(subs || [], eligibleUserIds);
  const payload = JSON.stringify(buildPushPayload(row, APP_URL));

  // Step 4 — send. Same 404/410-means-dead-subscription hygiene as webpush-notify.mjs's own
  // sendWebPush() (standard Web Push convention) -- deletes the row right here rather than
  // leaving an unreachable device to accumulate failed sends forever.
  let delivered = 0, failed = 0;
  for (const sub of targets) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } }, payload);
      delivered++;
    } catch (e) {
      failed++;
      const status = (e as any)?.statusCode;
      if (status === 404 || status === 410) {
        const { error: delErr } = await svc.from('push_subscriptions').delete().eq('id', sub.id);
        if (delErr) console.warn('[send-push] failed to delete expired subscription row:', delErr.message);
      } else {
        console.warn(`[send-push] send failed${status ? ` (status ${status})` : ''}: ${(e as any)?.message || e}`);
      }
    }
  }
  return json({ delivered, failed, targeted: targets.length });
});
