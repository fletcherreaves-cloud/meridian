#!/usr/bin/env node
// scripts/report-email-send.mjs -- scheduled "Email me weekly" for My Reports (card req-1797366000009).
//
// Run hourly (the workflow's schedule is COMMENTED OUT today -- see .github/workflows/report-email-send.yml).
// It does real work only for subscriptions whose CT weekday + hour match "now".
//
// SENDING IS OFF. Per-tenant kill switch: public.report_email_settings.sending_enabled (default false;
// only admin/owner can write it). Off => a dry-run record per due subscription in public.report_email_runs
// and no mail call of any kind. Two more locks stay even if someone flips the switch: REPORT_EMAIL_DRY_RUN_ONLY=1
// (the workflow sets it, so a live send needs a workflow edit too) and resend-notify.mjs's owner-only
// recipient gate (EMAIL_DIGESTS_OWNER_ONLY_GATE).
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. RESEND_API_KEY is deliberately NOT needed
// for a dry run and the workflow does not provide it.
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { postResend, gateRecipients } from './lib/resend-notify.mjs';
import { runReportEmailSchedule } from './lib/report-email.mjs';
import { RENDERERS } from './lib/report-email-renderers.mjs';
import { activeStoreLocs, INV_ORG_COORDS, supervisorGroups } from '../src/constants.js';

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// Owner-only gate applies on top of the kill switch; resolves true only if every capped send worked.
const mailer = async ({ to, subject, html, attachments }) =>
  (await Promise.all(gateRecipients([to]).map(t => postResend({ to: t, subject, html, attachments })))).every(Boolean);

async function main() {
  if (!supabase) { console.log('[report-email-send] no Supabase credentials, nothing to do'); return; }
  const out = await runReportEmailSchedule({
    supabase, renderers: RENDERERS, mailer,
    forceDryRun: process.env.REPORT_EMAIL_DRY_RUN_ONLY === '1',
    activeLocs: activeStoreLocs(), stateOf: (l) => INV_ORG_COORDS?.[l]?.state || null, groups: supervisorGroups() || {},
    log: (m) => console.warn('[report-email-send]', m),
  });
  const by = {};
  for (const r of out.records) by[r.status] = (by[r.status] || 0) + 1;
  console.log(`[report-email-send] due ${out.considered}; recorded ${out.records.length}`, JSON.stringify(by), `tenants with sending on: ${out.sendingTenants.length}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[report-email-send] fatal:', err.message); process.exit(1); });
}
