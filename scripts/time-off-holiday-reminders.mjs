#!/usr/bin/env node
// scripts/time-off-holiday-reminders.mjs — Holiday-month reminders (owner ask, 2026-12-08:
// "ability to send reminders to users tho use them in holiday month"). Same shape as
// scripts/time-off-escalate.mjs: service-role client reads, src/engine/time-off.js's
// holidayReminderCandidates() decides WHO/WHEN (pure, unit-tested), this file only does I/O.
//
// Runs weekly (.github/workflows/time-off-holiday-reminders.yml) — the engine function itself
// gates on "is today's month a real holiday month" (May/November/December), so a run in any
// other month loads nothing and exits as a clean no-op. One in-app bell notification per
// eligible person per holiday month, guarded against re-firing by checking for an existing
// 'time_off_holiday_reminder' notification targeting that person created this same month before
// inserting another — idempotent across however many times this runs within one holiday month.
//
// Scope note, deliberate (same posture time-off-escalate.mjs's own header documents for its own
// escalation notifications): this inserts the IN-APP BELL row only (notify_push/notify_email set
// true on the row, matching notifyTimeOffEvent()'s own flags, so the per-recipient preference
// gate in supabase/functions/send-push/index.ts would honor them) but does NOT itself call that
// edge function to fire the push/email send. Doing that needs a signed-in user JWT (send-push
// verifies a real session, see that function's own header) — scripts/sage-run.mjs mints one by
// signing in a dedicated SAGE_RUNNER service account, but that account is SAGE-specific and no
// equivalent runner account/secret exists for this job. Minting one is a credential decision for
// the owner, not something to invent silently here. The in-app bell alone still delivers the
// actual reminder (My Time Off → bell icon); push/email can be wired in a follow-on once a runner
// credential exists for it.
//
// Required env vars (same names every other service-role script in scripts/ reads):
//   VITE_SUPABASE_URL          — Supabase project URL
//   SUPABASE_SERVICE_ROLE_KEY  — service role key (bypasses RLS; the job acts as "system")
// Optional:
//   TIME_OFF_HOLIDAY_REMINDERS_DRY_RUN=1 — compute candidates and print, write nothing
//   TIME_OFF_HOLIDAY_REMINDERS_DEBUG=1   — verbose logging

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { holidayReminderCandidates } from '../src/engine/time-off.js';
import { buildAppNotification } from '../src/engine/app-notifications.js';

const URL     = process.env.VITE_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DRY_RUN = process.env.TIME_OFF_HOLIDAY_REMINDERS_DRY_RUN === '1';
const DEBUG   = process.env.TIME_OFF_HOLIDAY_REMINDERS_DEBUG === '1';
const NOTIF_TYPE = 'time_off_holiday_reminder';
const PAGE = 1000;

function die(msg) { console.error('✗ ' + msg); process.exit(1); }

async function loadAll(db, table, cols) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select(cols).range(from, from + PAGE - 1);
    if (error) throw new Error(`load ${table}: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

// Was this person already reminded THIS calendar month? (idempotency across repeated runs
// within the same holiday month — the month boundary, not a fixed day count, since this runs
// weekly and a holiday month is sometimes 4 weeks, sometimes 5.)
async function alreadyRemindedThisMonth(db, personId, monthStartIso) {
  const { data, error } = await db.from('app_notifications')
    .select('id').eq('type', NOTIF_TYPE).contains('target_user_ids', [personId])
    .gte('created_at', monthStartIso).limit(1);
  if (error) throw new Error('check existing reminder: ' + error.message);
  return !!(data && data.length);
}

async function main() {
  if (!URL || !SERVICE) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  const db = safeCreateClient(URL, SERVICE);
  if (!db) die('could not construct a Supabase client.');

  const now = new Date();
  const balanceRows = await loadAll(db, 'time_off_balances', 'person_id, loc, bucket, year, granted_days, carried_in_days, used_days, adjusted_days');
  const balances = balanceRows.map(b => ({
    personId: b.person_id, loc: b.loc, bucket: b.bucket, year: b.year,
    grantedDays: Number(b.granted_days) || 0, carriedInDays: Number(b.carried_in_days) || 0,
    usedDays: Number(b.used_days) || 0, adjustedDays: Number(b.adjusted_days) || 0,
  }));
  const requestRows = await loadAll(db, 'time_off_requests', 'person_id, bucket, start_date, end_date, status');
  const requests = requestRows.map(r => ({ personId: r.person_id, bucket: r.bucket, startDate: r.start_date, endDate: r.end_date, status: r.status }));

  const candidates = holidayReminderCandidates({ balances, requests, today: now });
  console.log(`Time Off holiday reminders · ${now.toISOString()} · ${candidates.length} candidate(s)${DRY_RUN ? ' (DRY RUN)' : ''}.`);
  if (!candidates.length) return;

  const monthStartIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  let sent = 0, skipped = 0, failed = 0;
  for (const c of candidates) {
    try {
      if (await alreadyRemindedThisMonth(db, c.personId, monthStartIso)) {
        skipped++;
        if (DEBUG) console.log(`  · already reminded this month: ${c.personId}`);
        continue;
      }
      if (DEBUG || DRY_RUN) console.log(`  ▶ remind ${c.personId} (${c.label}, ${c.year})`);
      if (DRY_RUN) continue;
      const row = {
        ...buildAppNotification({
          type: NOTIF_TYPE, title: `Use your ${c.label} day this month`,
          detail: `Holidays don't carry over — take your extra day off sometime in ${c.label.includes('Day') ? c.label : c.label + ' month'} or it's forfeited at month-end.`,
          loc: c.loc, severity: 'info', link: 'time-off', notifyPush: true, notifyEmail: true,
        }),
        target_user_ids: [c.personId],
      };
      const { error } = await db.from('app_notifications').insert(row);
      if (error) throw new Error(error.message);
      sent++;
    } catch (e) {
      failed++;
      console.error(`  ✗ ${c.personId}: ${e.message}`);
    }
  }
  console.log(`Done — ${sent} reminder(s) sent, ${skipped} already reminded this month, ${failed} failed.`);
  if (failed) process.exit(1); // let sync-failure-watch.yml surface it
}

main().catch(e => die(e.stack || e.message));
