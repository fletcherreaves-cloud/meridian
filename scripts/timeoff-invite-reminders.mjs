#!/usr/bin/env node
// scripts/timeoff-invite-reminders.mjs -- automated invite reminders (owner ask 2026-12-21: "pre-select how many
// reminders to send and on what days ... I would think we just auto send those messages out as well").
//
// Who gets one: an invite that was sent (pending_invites.invited_at), whose person has never signed in
// (auth.users.last_sign_in_at), whose address is not flagged bounced / spam, and who is due per the settings
// (time_off_comm_settings.reminder_days, default 4 days before the 7-day link expires, 2 days before, last day).
// The rule itself, and why it can never loop, is in src/engine/time-off-comms.js (inviteReminderState).
//
// How it sends: exactly the path a manual re-invite takes after the account exists -- Auth's signInWithOtp with
// shouldCreateUser:false -- so the Auth hook (supabase/functions/auth-send-email) sends the same branded invite email.
// Right before each request this writes a 'queued' invite_reminder row to email_log; the hook claims that row, puts
// "Reminder:" on the subject and records Resend's message id on it. If Auth refuses (rate limit, bad address) the row is
// marked failed with the reason.
//
// Throttle: the project's Auth limit is 150 sign-in links an hour (rate_limit_otp). Each run sends at most
// REMINDERS_MAX_PER_RUN (default 60), less whatever invites / sign-in links the log shows in the trailing hour, capped so
// the hour never passes 100 automated + manual. Sends are spaced (REMINDERS_SPACING_MS, default 4s). Anything left over
// is reported as deferred and picked up by the next run (the workflow runs three times a day, an hour-plus apart).
//
// Daytime only (owner ask 2027-01-01): a run that starts outside 8am-7pm Chicago time sends nothing (isReminderHour). GitHub
// starts scheduled runs late, so the clock in the workflow alone cannot promise that. A dry run prints at any hour.
//
// Env (same names every service-role script uses):
//   VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   -- reads + email_log / pending_invites writes
//   VITE_SUPABASE_ANON_KEY                          -- the public key the sign-in link request goes out under
// Optional: TIMEOFF_REMINDERS_DRY_RUN=1 (plan and print only), REMINDERS_MAX_PER_RUN, REMINDERS_SPACING_MS,
//   MERIDIAN_APP_URL (where the link lands; default the production URL)

import { pathToFileURL } from 'node:url';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import {
  planInviteReminders, reminderBudget, reminderBookkeepingPatch, isRetryableSendError, reminderDayLabel, AUTOMATED_HOURLY_CAP, chicagoHour,
} from '../src/engine/time-off-comms.js';
import { loadCommSettings, loadSentInvites, loadAccounts, loadSuppressions, activeSuppressedSet, countRecentLinkSends } from './lib/timeoff-comms-io.mjs';

// Sends happen between 8:00am and 6:59pm Chicago time, whatever daylight saving is doing.
export function isReminderHour(now) {
  const h = chicagoHour(now);
  return h >= 8 && h < 19;
}

const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));

// The whole run, with every outside dependency passed in so the test drives the real call sites.
//   db: service-role client; otp: a client whose auth.signInWithOtp sends the link (anon key).
export async function runInviteReminders({
  db, otp, now = new Date(), dryRun = false, maxPerRun = 60, hourlyCap = AUTOMATED_HOURLY_CAP, spacingMs = 4000,
  redirectTo = 'https://meridianbi.vercel.app/', log = console.log, sleep = sleepMs,
} = {}) {
  if (!dryRun && !isReminderHour(now)) {
    log('Outside 8am to 7pm Chicago time; nothing sent. The next daytime run picks up anyone who is due.');
    return { skipped: 'hour', sent: 0, failed: 0, deferred: 0 };
  }
  const settings = await loadCommSettings(db);
  if (!settings.remindersEnabled) {
    log('Reminders are turned off in Time Off > Communications > Settings. Nothing sent.');
    return { skipped: 'disabled', sent: 0, failed: 0, deferred: 0 };
  }
  const [invites, accounts, sups, sentLastHour] = await Promise.all([
    loadSentInvites(db), loadAccounts(db), loadSuppressions(db), countRecentLinkSends(db, now),
  ]);
  const budget = reminderBudget({ maxPerRun, hourlyCap, sentLastHour });
  const plan = planInviteReminders({
    invites, accounts, suppressed: activeSuppressedSet(sups), reminderDays: settings.reminderDays, enabled: true, now, budget,
  });
  log(`Reminder days: ${settings.reminderDays.map(reminderDayLabel).join(', ') || 'none'}. Invites checked: ${invites.length}.`);
  log(`States: ${Object.entries(plan.counts).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}.`);
  log(`Sign-in links in the last hour: ${sentLastHour}. This run may send ${budget}. Due: ${plan.due.length + plan.deferred.length}.`);

  let sent = 0, failed = 0;
  const failures = [];
  let n = 0;
  for (const st of plan.due) {
    const email = st.email;
    const ref = `#${++n}`; // run logs carry counts only; who got what is in Communications > email log
    const label = reminderDayLabel(st.dueOffset);
    if (dryRun) { log(`[dry run] would remind ${ref} (${label})`); continue; }

    const { data: q, error: qErr } = await db.from('email_log').insert({
      kind: 'invite_reminder', recipient_email: email, status: 'queued', source: 'invite-reminders',
      loc: st.invite?.stagedLoc ? String(st.invite.stagedLoc).replace(/^0+/, '') : null,
      profile_id: accounts.get(email)?.id || null,
      meta: { offset: st.dueOffset, anchor: st.anchor },
    }).select('id').maybeSingle();
    if (qErr) log(`  ! could not queue the log row for ${ref} (${qErr.message}); sending anyway`);

    let error = null;
    try {
      const res = await otp.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } });
      error = res?.error || null;
    } catch (e) { error = e; }

    if (error) {
      failed++;
      failures.push({ email, error: String(error.message || error) });
      if (q?.id) {
        await db.from('email_log').update({ status: 'failed', status_at: new Date().toISOString(), error: String(error.message || error).slice(0, 1000) })
          .eq('id', q.id).eq('status', 'queued');
      }
      // A rate limit or network blip is retried next run; a refused address is not retried every night.
      if (!isRetryableSendError(error)) await db.from('pending_invites').update(reminderBookkeepingPatch(st, { now })).eq('email', email);
      log(`  x ${ref} (${label}): send failed, see the email log`);
    } else {
      sent++;
      const { error: bErr } = await db.from('pending_invites').update(reminderBookkeepingPatch(st, { now })).eq('email', email);
      if (bErr) log(`  ! sent ${ref} but could not record it (${bErr.message})`);
      log(`  > ${ref} (${label})`);
    }
    if (spacingMs) await sleep(spacingMs);
  }
  const deferred = plan.deferred.length;
  log(`Done. Sent ${sent}, failed ${failed}, deferred to the next run ${deferred}${dryRun ? ' (dry run: nothing sent)' : ''}.`);
  return { sent, failed, deferred, budget, sentLastHour, counts: plan.counts, failures, due: plan.due.length };
}

async function main() {
  const url = process.env.VITE_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY, anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !service || !anon) { console.error('x VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and VITE_SUPABASE_ANON_KEY are required.'); process.exit(1); }
  const db = safeCreateClient(url, service), otp = safeCreateClient(url, anon);
  if (!db || !otp) { console.error('x could not construct Supabase clients.'); process.exit(1); }
  const res = await runInviteReminders({
    db, otp, dryRun: process.env.TIMEOFF_REMINDERS_DRY_RUN === '1',
    maxPerRun: Number(process.env.REMINDERS_MAX_PER_RUN) || 60,
    spacingMs: process.env.REMINDERS_SPACING_MS != null && process.env.REMINDERS_SPACING_MS !== '' ? Number(process.env.REMINDERS_SPACING_MS) : 4000,
    redirectTo: (process.env.MERIDIAN_APP_URL || 'https://meridianbi.vercel.app').replace(/\/?$/, '/'),
  });
  // A failed send is the 8am summary's job to report, not a reason to fail the workflow; a crash above is.
  if (res.failed && res.failed === res.due) console.warn(`Every send this run failed (${res.failed}). Check the Auth hook and Resend.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => { console.error('x ' + (e?.message || e)); process.exit(1); });
}
