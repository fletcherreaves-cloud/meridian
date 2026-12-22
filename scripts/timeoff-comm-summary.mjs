#!/usr/bin/env node
// scripts/timeoff-comm-summary.mjs -- the daily Time Off email summary for admins (owner ask 2026-12-21: "a summary
// notification to admins to act on detailing what went out, what was successful and what failed, so we can follow up
// and update emails if needed"; owner decision: 8am, to the owner and the office-staff Time Off super admin only).
//
// Recipients are exactly time_off_comm_settings.summary_recipient_ids (set in Time Off > Communications > Settings);
// nobody else is ever mailed, and an empty list sends nothing. It is NOT routed through resend-notify.mjs's
// owner-only digest gate on purpose: that gate would drop the second recipient the owner asked for.
//
// Content: the last 24 hours of email_log (sent / delivered / not confirmed / failed), every failed, bounced or
// spam-flagged address by name with the reason, invites running out with no reminders left, and reminders still
// waiting for the overnight run -- each linking into the console. The summary logs itself as kind admin_summary.
//
// Timing: the workflow fires at 13:05 and 14:05 UTC; only the run that lands between 8 and 10 o'clock Chicago time sends,
// and only if no summary went out in the last 20 hours -- so it is 8am CT through daylight saving with no double send.
//
// Env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY.
// Optional: TIMEOFF_SUMMARY_FORCE=1 (ignore the hour and the once-a-day guard), TIMEOFF_SUMMARY_DRY_RUN=1 (print, send
//   nothing), MERIDIAN_APP_URL.

import { pathToFileURL } from 'node:url';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { postResendWithId } from './lib/resend-notify.mjs';
import { logEmail } from '../supabase/functions/_shared/email-log.js';
import {
  summarizeEmailLog, commNeedsAttention, planInviteReminders, buildPersonResolver, buildCommSummaryEmail, isSummaryHour,
  DAY_MS, HOUR_MS, normEmail,
} from '../src/engine/time-off-comms.js';
import {
  loadCommSettings, loadSentInvites, loadAccounts, loadSuppressions, activeSuppressedSet, loadEmailLogSince, loadProfilesLite,
} from './lib/timeoff-comms-io.mjs';
import { sName } from '../src/constants.js';

export function consoleUrlFor(appUrl) {
  return `${String(appUrl || 'https://meridianbi.vercel.app').replace(/\/+$/, '')}/?panel=time-off&tab=communications`;
}

export async function runCommSummary({
  db, now = new Date(), force = false, dryRun = false, send = postResendWithId, appUrl = 'https://meridianbi.vercel.app', log = console.log,
} = {}) {
  if (!force && !isSummaryHour(now)) { log('Not the 8am Chicago window; nothing to do.'); return { skipped: 'hour' }; }
  const settings = await loadCommSettings(db);
  if (!settings.summaryEnabled) { log('The daily summary is turned off in Settings.'); return { skipped: 'disabled' }; }
  if (!settings.summaryRecipientIds.length) { log('No summary recipients are set (Time Off > Communications > Settings). Nothing sent.'); return { skipped: 'no_recipients' }; }

  if (!force) {
    const { data: recent, error } = await db.from('email_log').select('id').eq('kind', 'admin_summary').neq('status', 'failed')
      .gte('created_at', new Date(now.getTime() - 20 * HOUR_MS).toISOString()).limit(1);
    if (error) throw new Error('check earlier summary: ' + error.message);
    if (recent && recent.length) { log('A summary already went out in the last 20 hours.'); return { skipped: 'already_sent' }; }
  }

  const [logRows, sups, invites, accounts, profiles, staged] = await Promise.all([
    loadEmailLogSince(db, new Date(now.getTime() - 14 * DAY_MS).toISOString()),
    loadSuppressions(db), loadSentInvites(db), loadAccounts(db), loadProfilesLite(db),
    db.from('pending_invites').select('email, staged_name, staged_loc').then(r => (r.data || []).map(i => ({ email: i.email, stagedName: i.staged_name, stagedLoc: i.staged_loc }))),
  ]);
  const suppressed = activeSuppressedSet(sups);
  const plan = planInviteReminders({ invites, accounts, suppressed, reminderDays: settings.reminderDays, enabled: settings.remindersEnabled, now });
  const summary = summarizeEmailLog(logRows, { now });
  const attention = commNeedsAttention({ logRows, suppressions: sups, inviteStates: plan.states, now });
  const waiting = settings.remindersEnabled ? plan.due.length : 0;
  const resolve = buildPersonResolver({ profiles, pendingInvites: staged });
  const email = buildCommSummaryEmail({ now, summary, attention, waiting, consoleUrl: consoleUrlFor(appUrl), resolve, storeName: sName });

  const byId = new Map(profiles.map(p => [p.id, p]));
  const recipients = settings.summaryRecipientIds.map(id => byId.get(id)).filter(p => p && p.email);
  log(`Summary: ${summary.attempted} sent, ${summary.delivered} delivered, ${summary.failed} failed; ${attention.problems.length} to follow up; ${attention.expiring.length + attention.expired.length} invites out of reminders.`);
  let sent = 0, failed = 0;
  for (const p of recipients) {
    const to = normEmail(p.email);
    if (suppressed.has(to)) { log(`  - skipped a recipient whose address is flagged (${to})`); continue; }
    if (dryRun) { log(`[dry run] would send "${email.subject}" to ${to}`); continue; }
    const r = await send({ to, subject: email.subject, html: email.html, text: email.text, fromName: 'Time Off' });
    if (r.ok) sent++; else failed++;
    await logEmail(db, { kind: 'admin_summary', email: to, profileId: p.id, subject: email.subject, providerMessageId: r.id || null,
      status: r.ok ? 'sent' : 'failed', error: r.ok ? null : r.error, source: 'comm-summary' });
  }
  if (recipients.length < settings.summaryRecipientIds.length) log(`  ! ${settings.summaryRecipientIds.length - recipients.length} recipient(s) have no profile email.`);
  log(`Done. Sent ${sent}, failed ${failed}${dryRun ? ' (dry run)' : ''}.`);
  return { sent, failed, summary, attention, recipients: recipients.length, subject: email.subject };
}

async function main() {
  const url = process.env.VITE_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) { console.error('x VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.'); process.exit(1); }
  const db = safeCreateClient(url, service);
  if (!db) { console.error('x could not construct a Supabase client.'); process.exit(1); }
  const res = await runCommSummary({
    db, force: process.env.TIMEOFF_SUMMARY_FORCE === '1', dryRun: process.env.TIMEOFF_SUMMARY_DRY_RUN === '1',
    appUrl: process.env.MERIDIAN_APP_URL || 'https://meridianbi.vercel.app',
  });
  if (res.failed && !res.sent) process.exit(1); // every recipient failed: let Sync Failure Watch raise it
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => { console.error('x ' + (e?.message || e)); process.exit(1); });
}
