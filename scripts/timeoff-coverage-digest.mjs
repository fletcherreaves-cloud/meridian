#!/usr/bin/env node
// scripts/timeoff-coverage-digest.mjs -- the weekly Time Off coverage email (owner, 2026-12-21: "send a short weekly
// coverage digest to each GM (pending requests, who's off next week, low balances), so approvals don't stall", rolled up
// for everyone above the GMs; emailed by default with an opt-out; Monday 8am Central).
//
// What goes in it, who gets it and when nothing is sent: src/engine/time-off-digest.js (pure, tested). This file only
// reads, sends and logs.
//
// WHO IT GOES TO -- the same gate as every other Time Off email (supabase/functions/send-push/push-targets.js's
// readTimeOffEmailConfig + planTimeOffEmails). Until the owner says "start emails" (TIMEOFF_EMAIL_MODE unset or
// 'owner_only') every digest goes ONLY to the owner's address, subject "[For <name>, <role>] ...", with a banner naming
// the person it was meant for. No bypass. ⚠️ That setting is read here from the WORKFLOW's environment (GitHub
// repository variables), which is a separate store from the Edge Function secret of the same name: flipping one does
// not flip the other. Both default to owner_only, so forgetting one fails safe (the owner keeps getting previews).
//
// Logging: every send writes an email_log row (kind 'digest', profile_id = the person it was meant for, loc = the store
// for a one-store digest, Resend's message id) through supabase/functions/_shared/email-log.js's logEmail, which never
// throws, so logging can never block or fail a send.
//
// Timing: the workflow fires Mondays at 13:11 and 14:11 UTC; only a run in the 8 o'clock Chicago window sends (8-10, to
// tolerate a late GitHub start), and nobody gets two digests within 6 days (checked per person in email_log), so
// daylight saving needs no cron edit and a re-run after a partial failure finishes the rest without repeats.
//
// Throttle: Resend allows a few requests a second; sends are spaced DIGEST_SPACING_MS (default 700 ms) and a 429 is
// retried once after 2 s. ~40 digests take well under a minute.
//
// Env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY.
// Optional: TIMEOFF_EMAIL_MODE / TIMEOFF_EMAIL_OWNER / TIMEOFF_EMAIL_ALLOWLIST (the gate, see above),
//   TIMEOFF_DIGEST_FORCE=1 (ignore the Monday-8am window and the once-a-week guard), TIMEOFF_DIGEST_DRY_RUN=1 (build
//   and print, send nothing),
//   TIMEOFF_DIGEST_SEND_ALL_CLEAR=1 (send a one-line "all clear" instead of skipping someone with nothing to report),
//   DIGEST_SPACING_MS, MERIDIAN_APP_URL.

import { pathToFileURL } from 'node:url';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { postResendWithId } from './lib/resend-notify.mjs';
import { logEmail } from '../supabase/functions/_shared/email-log.js';
import { readTimeOffEmailConfig, planTimeOffEmails } from '../supabase/functions/send-push/push-targets.js';
import { loadSuppressions, activeSuppressedSet } from './lib/timeoff-comms-io.mjs';
import {
  loadDigestProfiles, loadDigestRequests, loadApprovalSteps, loadDigestBalances, loadDigestPolicies, loadNotifPrefs,
  loadRecentDigestProfileIds, loadDigestSettings, loadTimeOffSuperAdminIds,
} from './lib/timeoff-digest-io.mjs';
import {
  planCoverageDigests, digestDelivery, buildCoverageDigestEmail, isDigestWindow, digestWeeks, receivesCoverageDigest,
  DIGEST_RESEND_GAP_MS,
} from '../src/engine/time-off-digest.js';
import { timeOffCurrentYear } from '../src/engine/time-off.js';
import { sNameC } from '../src/constants.js';

const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));

export async function runCoverageDigest({
  db, now = new Date(), force = false, dryRun = false, send = postResendWithId, env = process.env,
  appUrl = 'https://meridianbi.vercel.app', sendAllClear = false, spacingMs = 700,
  log = console.log, sleep = sleepMs,
} = {}) {
  if (!force && !isDigestWindow(now)) { log('Not Monday in the 8am Chicago window; nothing to do.'); return { skipped: 'window', sent: 0, failed: 0 }; }
  const config = readTimeOffEmailConfig(env);
  const weeks = digestWeeks(now);
  const year = timeOffCurrentYear(new Date(`${weeks.today}T12:00:00Z`));

  const [profiles, requests, balances, policies, sups, settings, superAdminIds] = await Promise.all([
    loadDigestProfiles(db), loadDigestRequests(db, weeks.thisWeek.from), loadDigestBalances(db, year), loadDigestPolicies(db), loadSuppressions(db),
    loadDigestSettings(db), loadTimeOffSuperAdminIds(db),
  ]);
  const candidates = profiles.filter(p => receivesCoverageDigest(p.role) || settings.extraIds.has(p.id)).map(p => p.id);
  const [steps, prefsByUserId, recent] = await Promise.all([
    loadApprovalSteps(db, requests.filter(r => r.status === 'pending').map(r => r.id)),
    loadNotifPrefs(db, candidates),
    force ? Promise.resolve(new Set()) : loadRecentDigestProfileIds(db, new Date(now.getTime() - DIGEST_RESEND_GAP_MS).toISOString()),
  ]);
  const suppressed = activeSuppressedSet(sups);
  const plan = planCoverageDigests({
    profiles, requests, steps, balances, prefsByUserId, enabledStates: policies.enabledStates, now, sendAllClear,
    lowBalanceDays: settings.lowBalanceDays, extraIds: settings.extraIds, allStoreIds: superAdminIds,
  });
  const why = plan.skipped.reduce((m, s) => ({ ...m, [s.reason]: (m[s.reason] || 0) + 1 }), {});
  log(`Week of ${weeks.thisWeek.from}. Mode: ${config.mode}. ${plan.digests.length} digest(s) to build; skipped: ${Object.entries(why).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}.`);

  let sent = 0, failed = 0, notSent = 0, first = true;
  const results = [];
  for (const d of plan.digests) {
    const who = `${d.recipient.role} (${d.kind}, ${d.stores.length} store${d.stores.length === 1 ? '' : 's'})`; // role only: run logs carry no names or addresses
    if (recent.has(d.recipient.id)) { log(`  - ${who}: already sent this week`); notSent++; continue; }
    const delivery = digestDelivery(d, { config, planEmails: planTimeOffEmails });
    if (!delivery.to) { log(`  - ${who}: not sent (${delivery.reason})`); notSent++; results.push({ profileId: d.recipient.id, skipped: delivery.reason }); continue; }
    if (suppressed.has(delivery.to)) { log(`  - ${who}: not sent, the address is flagged bounced or spam`); notSent++; results.push({ profileId: d.recipient.id, skipped: 'suppressed' }); continue; }
    const email = buildCoverageDigestEmail(d, {
      now, appUrl, storeName: sNameC, policies,
      preview: delivery.preview ? { name: d.recipient.name, email: d.recipient.email, noAddress: !delivery.ownAddressOk } : null,
    });
    if (dryRun) { log(`[dry run] would send "${email.subject}"`); results.push({ profileId: d.recipient.id, to: delivery.to, subject: email.subject, dryRun: true }); continue; }
    if (!first) await sleep(spacingMs);
    first = false;
    let r = await send({ to: delivery.to, subject: email.subject, html: email.html, text: email.text, fromName: 'Time Off' });
    if (!r.ok && /\b429\b|rate.?limit/i.test(String(r.error || ''))) { await sleep(2000); r = await send({ to: delivery.to, subject: email.subject, html: email.html, text: email.text, fromName: 'Time Off' }); }
    if (r.ok) sent++; else failed++;
    log(`  ${r.ok ? '+' : 'x'} ${who} -> ${delivery.preview ? 'owner preview' : 'own address'}${r.ok ? '' : ': failed, see the email log'}`);
    await logEmail(db, {
      kind: 'digest', email: delivery.to, profileId: d.recipient.id, loc: d.kind === 'store' ? d.stores[0].loc : null,
      subject: email.subject, providerMessageId: r.id || null, status: r.ok ? 'sent' : 'failed', error: r.ok ? null : r.error,
      source: 'coverage-digest',
      meta: { mode: config.mode, intendedFor: d.recipient.id, digestKind: d.kind, locs: d.stores.map(s => s.loc), week: weeks.thisWeek.from },
    });
    results.push({ profileId: d.recipient.id, to: delivery.to, subject: email.subject, ok: r.ok });
  }
  log(`Done. Sent ${sent}, failed ${failed}, not sent ${notSent}${dryRun ? ' (dry run)' : ''}.`);
  return { sent, failed, notSent, digests: plan.digests.length, skipped: plan.skipped, results, mode: config.mode };
}

async function main() {
  const url = process.env.VITE_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) { console.error('x VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.'); process.exit(1); }
  const db = safeCreateClient(url, service);
  if (!db) { console.error('x could not construct a Supabase client.'); process.exit(1); }
  const res = await runCoverageDigest({
    db, force: process.env.TIMEOFF_DIGEST_FORCE === '1', dryRun: process.env.TIMEOFF_DIGEST_DRY_RUN === '1',
    sendAllClear: process.env.TIMEOFF_DIGEST_SEND_ALL_CLEAR === '1',
    spacingMs: Number(process.env.DIGEST_SPACING_MS) || 700, appUrl: process.env.MERIDIAN_APP_URL || 'https://meridianbi.vercel.app',
  });
  if (res.failed && !res.sent) process.exit(1); // every send failed: let Sync Failure Watch raise it
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => { console.error('x ' + (e?.message || e)); process.exit(1); });
}
