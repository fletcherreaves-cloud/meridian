// supabase/functions/resend-webhook/index.ts -- receives Resend delivery events (sent / delivered / delivery_delayed /
// bounced / complained / failed) and updates email_log + email_suppressions (Time Off communication console, 2026-12-22).
// All logic lives in ./handler.js (plain JS, unit-tested); this file only wires it up.
//
// SECURITY: Resend signs every webhook Svix-style (svix-id / svix-timestamp / svix-signature, HMAC-SHA256 with the
// endpoint's "whsec_..." signing secret). handler.js verifies that signature (5-minute timestamp tolerance) BEFORE
// reading anything, and rejects an unsigned or mis-signed call with 401. The secret is read from the environment and
// never logged.
//
// Deploy:  supabase functions deploy resend-webhook --no-verify-jwt
//   (--no-verify-jwt: Resend calls with its own signature, not a Supabase JWT.)
// Secrets:
//   RESEND_WEBHOOK_SECRET  -- the signing secret Resend shows for this endpoint (Resend dashboard > Webhooks > the
//                             endpoint > Signing secret). Set with `supabase secrets set RESEND_WEBHOOK_SECRET=...`.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY -- already present for every function.
// Resend endpoint URL: https://<project-ref>.supabase.co/functions/v1/resend-webhook
//   events: email.sent, email.delivered, email.delivery_delayed, email.bounced, email.complained, email.failed

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleResendWebhook } from './handler.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const SECRET = Deno.env.get('RESEND_WEBHOOK_SECRET') || '';

const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve((req: Request) => handleResendWebhook(req, { svc, secret: SECRET }));
