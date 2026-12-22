// supabase/functions/send-push/index.ts — client-callable per-user Web Push + (2026-12-07,
// follow-on dispatch) per-user email delivery. Today's only real VAPID sender
// (scripts/lib/webpush-notify.mjs) and only real email sender (scripts/lib/resend-notify.mjs) are
// both service-role/Node-only, built for scheduled GitHub Actions scripts — a live user action
// (approving/denying/submitting a Time Off request) runs in the browser, which has neither the
// service-role key nor those npm packages/secret reads. This is the missing client-callable entry
// point src/lib/supabase.js's notifyTimeOffEvent() calls fire-and-forget after every personal Time
// Off notification insert — one invocation now does both channels.
//
// Deploy:  supabase functions deploy send-push
// Secrets (a SEPARATE store from the GitHub Actions secrets scripts/lib/webpush-notify.mjs and
// scripts/lib/resend-notify.mjs read under the same names — `supabase secrets set ...` is
// required even though the names match):
//   VITE_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   -- same VAPID keypair, see webpush-notify.mjs
//   RESEND_API_KEY                             -- same Resend account resend-notify.mjs uses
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
//  3. Resolving WHICH subscriptions to push to / WHO is email-eligible (another user's
//     push_subscriptions row, another user's own saved push/email preference) both need
//     service-role — user_settings is strictly own-row RLS (schema-multitenant-phase2-rls.sql:
//     "Enforce own-row only... isolating by tenant would let every user in a tenant read each
//     other's settings"), so the CALLER's own JWT could never read the recipient's prefs even
//     inside the same tenant. That is exactly why this preference check has to live here rather
//     than in notifyTimeOffEvent() itself — see that function's own header comment in
//     src/lib/supabase.js.
//  4. Send push via VAPID web-push (`npm:web-push`, Deno's npm-specifier support).
//  5. Send email via a plain `fetch` to the Resend API — NOT resend-notify.mjs's postResend()
//     itself, which is a Node ESM module (reads `process.env`, bare Node import) and isn't
//     Deno-importable; the request shape is mirrored by hand instead, same precedent this repo's
//     other Resend-calling Edge Function (supabase/functions/equipment-survey/index.ts) already
//     set for the identical reason.
//
// ⚠️ EMAIL RECIPIENT GATE (owner, 2026-12-07; made a SETTING 2026-12-19, readiness audit B5).
// The 2026-12-07 safety gate hardcoded one address, TIMEOFF_EMAIL_TO_OWNER_ONLY, so every Time Off
// email went to the owner regardless of whom the event was about -- approvers got nothing and the
// owner got one per event. That constant is gone; the recipient now comes from Edge Function
// secrets read per request (see push-targets.js's "Time Off email recipient gate" block for the
// full list): TIMEOFF_EMAIL_MODE = 'owner_only' (DEFAULT -- unset behaves exactly as before) or
// 'recipient' (each eligible person's own profiles.email), with TIMEOFF_EMAIL_ALLOWLIST to confine
// a test to throwaway addresses and TIMEOFF_EMAIL_APPROVER=off to keep approver events in-app only.
// The per-user opt-out check (usesPersonalEmailPrefs/filterByPersonalEmailPrefs) runs in both modes.
// DEPLOYED as v9 on 2026-12-21 with the owner's go (for the Time Off sender name and line breaks). No
// TIMEOFF_EMAIL_MODE secret is set, so it runs owner_only: every Time Off email still goes to the owner only.
// Switching to 'recipient' is the separate "start emails" decision. See memory/plan-timeoff-email-recipients-2026-12-19.md.
//
// ⚠️ NOT independently deploy-verified this session (no `supabase` CLI access in this sandbox,
// same limitation every other edge-function dispatch in this repo's memory/ notes records) —
// see memory/finding-timeoff-email-delivery-2026-12-07.md for exactly what was and wasn't checked.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import {
  resolveTargetUserIds, filterSubscriptionsByUserIds, usesPersonalPushPrefs,
  filterByPersonalPushPrefs, usesPersonalEmailPrefs, filterByPersonalEmailPrefs,
  buildPushPayload, buildEmailContent, emailFromName, readTimeOffEmailConfig, planTimeOffEmails, emailLogKindFor,
} from './push-targets.js';
// Email log (Time Off communication console, 2026-12-22) -- one email_log row per email, with Resend's message id.
// logEmail never throws and is time-boxed, so it can't block or fail a send.
import { logEmail, resendMessageId } from '../_shared/email-log.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_PUBLIC = Deno.env.get('VITE_VAPID_PUBLIC_KEY');
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY');
const APP_URL = Deno.env.get('MERIDIAN_APP_URL') || 'https://meridianbi.vercel.app';
// Same VAPID subject scripts/lib/webpush-notify.mjs already uses — a push service may show this
// to a user/operator, so it stays identical across both senders rather than a second contact.
const VAPID_SUBJECT = 'mailto:fletcher.reaves@mcreaves.com';

// Resend — mirrors supabase/functions/equipment-survey/index.ts's own RESEND_URL/RESEND_FROM
// constants (that file's own comment explains why: resend-notify.mjs is Node-only and can't be
// imported into a Deno Edge Function, so the request shape is hand-mirrored instead of shared).
// RESEND_FROM is kept in sync by hand with resend-notify.mjs's own constant of the same name.
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY');
const RESEND_URL = 'https://api.resend.com/emails';
const RESEND_FROM = 'Meridian <notifications@notify.meridianbi.app>';
// The sender address alone; the display name comes from emailFromName(row) ('Time Off' for Time Off events).
const RESEND_FROM_ADDRESS = 'notifications@notify.meridianbi.app';
// Recipient policy: see the file header's "EMAIL RECIPIENT GATE" comment (readTimeOffEmailConfig).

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

  // No early return on a missing VAPID config (there used to be one) — this function now also
  // sends email, which has its own, independent secret (RESEND_API_KEY) and must not be blocked
  // by push's configuration. Each channel checks its own secret right before it would send
  // (configureVapid() below, RESEND_API_KEY at Step 5) and skips itself alone when missing.

  // Step 2 — RLS-scoped read, confines this to the caller's own tenant (see header comment).
  const rls = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: auth } } });
  const { data: row } = await rls.from('app_notifications')
    .select('id,type,title,detail,loc,link,payload,notify_push,notify_email,target_user_ids,target_roles')
    .eq('id', notificationId).maybeSingle();
  if (!row) return json({ delivered: 0, reason: 'not found' }, 200);
  if (!row.notify_push && !row.notify_email) return json({ delivered: 0, emailSent: false, reason: 'not opted in' }, 200);

  // Step 3 — service-role for everything that needs to see across users (see header comment).
  const svc = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: subs, error: subsErr } = await svc.from('push_subscriptions').select('id,user_id,endpoint,p256dh,auth_key');
  if (subsErr) { console.warn('[send-push] push_subscriptions read error:', subsErr.message); return json({ delivered: 0, emailSent: false, error: subsErr.message }, 200); }

  let eligibleUserIds: Set<string> | null = null;
  if (row.target_user_ids?.length) {
    eligibleUserIds = resolveTargetUserIds(row, null);
  } else if (row.target_roles?.length) {
    const { data: profiles } = await svc.from('profiles').select('id,role,accessible_locs');
    eligibleUserIds = resolveTargetUserIds(row, profiles || []);
  }
  // else: eligibleUserIds stays null -- broadcast, matches every pre-targeting producer.

  // Resolve both channels' personal preferences off ONE user_settings read when either applies
  // (today, both usesPersonalPushPrefs/usesPersonalEmailPrefs share the identical condition --
  // type==='time_off' with target_user_ids -- so this is one query, not two).
  let emailRecipientIds = new Set<string>();
  if (eligibleUserIds && (usesPersonalPushPrefs(row) || usesPersonalEmailPrefs(row))) {
    const ids = [...eligibleUserIds];
    const { data: prefRows } = await svc.from('user_settings').select('user_id,value')
      .eq('key', 'timeoff_notif_prefs').in('user_id', ids);
    const prefsByUserId = new Map((prefRows || []).map((r: any) => [r.user_id, r.value]));
    if (usesPersonalEmailPrefs(row)) {
      emailRecipientIds = filterByPersonalEmailPrefs(eligibleUserIds, prefsByUserId);
    }
    if (usesPersonalPushPrefs(row)) {
      eligibleUserIds = filterByPersonalPushPrefs(eligibleUserIds, prefsByUserId);
    }
  }

  const targets = filterSubscriptionsByUserIds(subs || [], eligibleUserIds);
  const payload = JSON.stringify(buildPushPayload(row, APP_URL));

  // Step 4 — push. Same 404/410-means-dead-subscription hygiene as webpush-notify.mjs's own
  // sendWebPush() (standard Web Push convention) -- deletes the row right here rather than
  // leaving an unreachable device to accumulate failed sends forever.
  let delivered = 0, failed = 0;
  if (row.notify_push && configureVapid()) {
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
  } else if (row.notify_push) {
    console.warn('[send-push] VITE_VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY not set on this function — skipping push');
  }

  // Step 5 — email. Recipient policy comes from the secrets read by readTimeOffEmailConfig()
  // (default owner_only = today's behaviour; see the file header). `emailRecipientIds` already
  // reflects the REAL per-recipient opt-out, so someone who turned email off is never mailed in
  // either mode. One message per recipient, so no recipient ever sees another's address.
  let emailsSent = 0, emailsFailed = 0;
  let emailPlan: { to: string[]; skipped: Record<string, number>; mode: string } = { to: [], skipped: {}, mode: 'owner_only' };
  if (row.notify_email && emailRecipientIds.size) {
    const cfg = readTimeOffEmailConfig(Deno.env);
    const emailByUserId = new Map<string, string>();
    if (cfg.mode === 'recipient') {
      const { data: profs } = await svc.from('profiles').select('id,email').in('id', [...emailRecipientIds]);
      for (const p of profs || []) if (p.email) emailByUserId.set(p.id, p.email);
    }
    emailPlan = planTimeOffEmails({ row, recipientIds: emailRecipientIds, emailByUserId, config: cfg });
    if (!RESEND_API_KEY) {
      if (emailPlan.to.length) console.warn('[send-push] RESEND_API_KEY not set on this function — skipping email');
    } else if (emailPlan.to.length) {
      const { subject, html } = buildEmailContent(row, APP_URL);
      const kind = emailLogKindFor(row);
      const userIdByEmail = new Map([...emailByUserId].map(([id, em]) => [String(em).trim().toLowerCase(), id]));
      const logBase = (to: string) => ({ kind, email: to, subject, loc: row.loc || null, source: 'send-push',
        profileId: userIdByEmail.get(String(to).trim().toLowerCase()) || null,
        meta: { notification_id: row.id, mode: emailPlan.mode } });
      for (const to of emailPlan.to) {
        try {
          const resp = await fetch(RESEND_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: `${emailFromName(row)} <${RESEND_FROM_ADDRESS}>`, to: [to], subject, html }),
          });
          if (resp.ok) {
            emailsSent++;
            await logEmail(svc, { ...logBase(to), status: 'sent', providerMessageId: await resendMessageId(resp) });
          } else {
            emailsFailed++;
            let detail = '';
            try { detail = await resp.text(); } catch { /* ignore */ }
            console.warn(`[send-push] Resend API returned ${resp.status} for email: ${detail}`);
            await logEmail(svc, { ...logBase(to), status: 'failed', error: `Resend ${resp.status}: ${detail}` });
          }
        } catch (e) {
          emailsFailed++;
          console.warn(`[send-push] email send threw: ${(e as any)?.message || e}`);
          await logEmail(svc, { ...logBase(to), status: 'failed', error: String((e as any)?.message || e) });
        }
      }
    }
  }
  const emailSent = emailsSent > 0;

  return json({ delivered, failed, targeted: targets.length, emailSent, emailsSent, emailsFailed, emailMode: emailPlan.mode, emailSkipped: emailPlan.skipped });
});
