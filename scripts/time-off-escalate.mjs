#!/usr/bin/env node
// scripts/time-off-escalate.mjs — Time Off approval escalation timers (2026-12-06).
//
// Runs hourly in GitHub Actions (.github/workflows/time-off-escalate.yml), same shape as
// scripts/sage-run.mjs: service-role client, find due items, write results. For every PENDING
// time_off_requests row whose ACTIVE approval step (step_order = current_step) has sat undecided
// past its snapshotted escalate_after_hours, it:
//   1. marks that step decision='escalated', escalated_at=now   (compare-and-swap on 'pending')
//   2. writes a time_off_audit_log row, action 'request.escalate', actor_id null (= system)
//   3. advances the request's current_step to the next step in its snapshotted chain
//                                                                (compare-and-swap on current_step)
// All decision logic -- which step is active, when its clock started, whether it's due, what the
// next step is -- lives in src/engine/time-off.js's planEscalations() and is unit-tested there
// (src/__tests__/time-off-engine.test.js). This file only does I/O.
//
// Idempotent: a step already 'escalated' is never re-planned, and both writes are guarded on the
// state the plan was computed from, so two overlapping runs (or a human deciding mid-run) cannot
// double-escalate, double-log, or skip a step. If a run dies between write 1 and write 3, the next
// run sees an 'escalated' active step with current_step not advanced and plans an advance-only
// repair (no second audit row).
//
// Required env vars (same names every other service-role script in scripts/ reads):
//   VITE_SUPABASE_URL          — Supabase project URL
//   SUPABASE_SERVICE_ROLE_KEY  — service role key (bypasses RLS; the job acts as "system")
// Optional:
//   TIME_OFF_ESCALATE_DRY_RUN=1 — plan and print, write nothing
//   TIME_OFF_ESCALATE_DEBUG=1   — verbose logging
//   RESEND_API_KEY + TIMEOFF_EMAIL_MODE / _OWNER / _ALLOWLIST / _APPROVER — the next approver's email, through the same
//     gate as every Time Off email. Until TIMEOFF_EMAIL_MODE=recipient it goes to the owner only. No key = bell only.

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { planEscalations, timeOffNoticeDetail } from '../src/engine/time-off.js';
import { buildAppNotification } from '../src/engine/app-notifications.js';
import { pathToFileURL } from 'node:url';
import { syncAccountEmails } from './lib/timeoff-account-email-sync.mjs';
import { postResendWithId } from './lib/resend-notify.mjs';
import { loadNotifPrefs } from './lib/timeoff-digest-io.mjs';
import { loadSuppressions, activeSuppressedSet } from './lib/timeoff-comms-io.mjs';
import { logEmail } from '../supabase/functions/_shared/email-log.js';
import {
  readTimeOffEmailConfig, planTimeOffEmails, timeOffAddressBook, filterByPersonalEmailPrefs, buildEmailContent, TIME_OFF_FROM_NAME,
} from '../supabase/functions/send-push/push-targets.js';
import { sNameC } from '../src/constants.js';

const URL     = process.env.VITE_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DRY_RUN = process.env.TIME_OFF_ESCALATE_DRY_RUN === '1';
const DEBUG   = process.env.TIME_OFF_ESCALATE_DEBUG === '1';
const DEVICE  = 'github-actions:time-off-escalate';
const PAGE    = 1000;

function die(msg) { console.error('✗ ' + msg); process.exit(1); }

// Pending requests with their full snapshotted step chain (embedded via the request_id FK).
// Paginated -- PostgREST caps a response at 1000 rows (CLAUDE.md: loadQsrActSummary's truncation).
async function loadPending(db) {
  const requests = [], steps = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('time_off_requests')
      .select('id, status, current_step, created_at, person_id, loc, bucket, start_date, end_date, days_requested, time_off_approval_steps(id, request_id, step_order, approver_person_id, escalate_after_hours, decision, decided_at, escalated_at)')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error('load time_off_requests: ' + error.message);
    for (const r of data || []) {
      requests.push({
        id: r.id, status: r.status, currentStep: r.current_step, createdAt: r.created_at,
        personId: r.person_id, loc: r.loc, bucket: r.bucket, startDate: r.start_date, endDate: r.end_date, daysRequested: Number(r.days_requested) || null,
      });
      for (const s of r.time_off_approval_steps || []) {
        steps.push({
          id: s.id, requestId: s.request_id, stepOrder: s.step_order, approverPersonId: s.approver_person_id,
          escalateAfterHours: s.escalate_after_hours, decision: s.decision, decidedAt: s.decided_at, escalatedAt: s.escalated_at,
        });
      }
    }
    if (!data || data.length < PAGE) break;
  }
  return { requests, steps };
}

async function advance(db, a) {
  const { data, error } = await db.from('time_off_requests')
    .update({ current_step: a.toStep })
    .eq('id', a.requestId).eq('current_step', a.fromStep).eq('status', 'pending')
    .select('id');
  if (error) throw new Error('advance current_step: ' + error.message);
  return (data || []).length > 0;
}

async function escalate(db, a, nowIso) {
  // 1) Step -> escalated, only if still pending (a human may have decided since we loaded).
  const { data: stepRows, error: stepErr } = await db.from('time_off_approval_steps')
    .update({ decision: 'escalated', escalated_at: nowIso })
    .eq('id', a.stepId).eq('decision', 'pending')
    .select('id');
  if (stepErr) throw new Error('escalate step: ' + stepErr.message);
  if (!stepRows || !stepRows.length) return 'raced';

  // 2) Audit row. Same action-name convention as the rest of the schema ('request.<verb>'),
  // actor_id null = system/automated, per time_off_audit_log's own column comment.
  const { error: logErr } = await db.from('time_off_audit_log').insert({
    actor_id: null, action: 'request.escalate', target_type: 'time_off_requests', target_id: String(a.requestId),
    before_data: { current_step: a.fromStep, step_id: a.stepId, decision: 'pending' },
    after_data: { current_step: a.toStep, step_id: a.stepId, decision: 'escalated', escalated_at: nowIso, active_since: a.activeSince, due_at: a.dueAt },
    device_info: DEVICE,
  });
  if (logErr) console.error(`  ⚠ audit log write failed for request ${a.requestId}: ${logErr.message}`);

  // 3) Advance the request to the next step in its chain.
  return (await advance(db, a)) ? 'escalated' : 'escalated-no-advance';
}

// Tell the next approver: a bell notice (the same app_notifications / target_user_ids row notifyTimeOffEvent() writes) and
// an email (owner, 2026-12-22). A bell alone reaches only someone who opens the app. The email is sent here, not through
// send-push, because that function needs a signed-in user; the row says notifyEmail:false so nothing else sends a second
// one. Same gate, opt-out, bounce list and email_log as every other Time Off email. Never throws: a failed notice must
// not fail the escalation it reports.
async function notifyEscalation(db, a, steps, requests, { env, send, appUrl }) {
  const nextStep = steps.find(s => s.requestId === a.requestId && s.stepOrder === a.toStep);
  const to = nextStep?.approverPersonId;
  if (!to) return; // graph-only step (no Meridian login) -- nobody to notify
  let row;
  try {
    const r = requests.find(x => x.id === a.requestId) || {};
    const prior = steps.find(s => s.requestId === a.requestId && s.stepOrder === a.fromStep)?.approverPersonId;
    const { data: people } = await db.from('profiles').select('id, name, email, work_email').in('id', [r.personId, prior, to].filter(Boolean));
    const nameOf = id => { const n = (people || []).find(p => p.id === id)?.name; return n && !String(n).includes('@') ? n : null; };
    const what = timeOffNoticeDetail({ mode: 'request', who: nameOf(r.personId) || 'Someone', storeLabel: r.loc ? sNameC(r.loc) : null,
      bucket: r.bucket, startDate: r.startDate, endDate: r.endDate, days: r.daysRequested });
    row = {
      ...buildAppNotification({
        type: 'time_off', title: 'Time off request waiting on you', loc: r.loc || undefined,
        detail: `${what}\n${nameOf(prior) || 'The earlier approver'} has not answered yet, so it is now with you. Either of you can approve or deny it.`,
        link: 'time-off', severity: 'warn', payload: { requestId: a.requestId }, notifyPush: false, notifyEmail: false,
      }),
      target_user_ids: [to],
    };
    const { error } = await db.from('app_notifications').insert(row);
    if (error) console.warn(`  ⚠ escalation notification insert failed for request ${a.requestId}: ${error.message}`);
    if (!send) return;
    const eligible = filterByPersonalEmailPrefs([to], await loadNotifPrefs(db, [to]));
    const plan = planTimeOffEmails({ row, recipientIds: eligible, emailByUserId: timeOffAddressBook(row, people), config: readTimeOffEmailConfig(env) });
    const flagged = plan.to.length ? activeSuppressedSet(await loadSuppressions(db)) : new Set();
    const { subject, html } = buildEmailContent(row, appUrl);
    for (const addr of plan.to.filter(x => !flagged.has(x))) {
      const res = await send({ to: addr, subject, html, text: row.detail, fromName: TIME_OFF_FROM_NAME });
      if (!res.ok) console.warn(`  ⚠ escalation email failed for request ${a.requestId}: ${res.error}`);
      await logEmail(db, { kind: 'time_off_notice', email: addr, profileId: to, loc: r.loc || null, subject, providerMessageId: res.id || null,
        status: res.ok ? 'sent' : 'failed', error: res.ok ? null : res.error, source: 'time-off-escalate', meta: { mode: plan.mode, request_id: a.requestId } });
    }
  } catch (e) {
    console.warn(`  ⚠ escalation notification threw for request ${a.requestId}: ${e.message}`);
  }
}

export async function runEscalations({ db, now = new Date(), env = process.env, send = null, appUrl = 'https://meridianbi.vercel.app' }) {
  const notify = { env, send, appUrl };
  const nowIso = now.toISOString();
  const { requests, steps } = await loadPending(db);
  const plan = planEscalations({ requests, steps, now });
  const counts = { escalate: 0, advance: 0, exhausted: 0 };
  for (const a of plan) counts[a.kind]++;
  console.log(`Time Off escalation · ${nowIso} · ${requests.length} pending request(s), ${steps.length} step(s) · ` +
    `${counts.escalate} to escalate, ${counts.advance} to repair, ${counts.exhausted} exhausted${DRY_RUN ? ' (DRY RUN)' : ''}.`);

  let ok = 0, raced = 0, failed = 0;
  for (const a of plan) {
    const label = `request ${a.requestId} step ${a.fromStep}${a.toStep != null ? ' → ' + a.toStep : ''}`;
    if (a.kind === 'exhausted') {
      // Not an error -- the last approver in the chain has an escalation window configured but
      // there is nobody after them. Surfaced so an admin can see it; nothing is written.
      console.log(`  · exhausted: ${label} (due ${a.dueAt}, no later step to escalate to)`);
      continue;
    }
    if (DEBUG || DRY_RUN) console.log(`  ▶ ${a.kind}: ${label}${a.dueAt ? ` (active since ${a.activeSince}, due ${a.dueAt})` : ''}`);
    if (DRY_RUN) continue;
    try {
      if (a.kind === 'advance') {
        if (await advance(db, a)) { ok++; console.log(`  ✓ repaired: ${label}`); } else raced++;
      } else {
        const res = await escalate(db, a, nowIso);
        if (res === 'escalated') { ok++; console.log(`  ✓ escalated: ${label}`); await notifyEscalation(db, a, steps, requests, notify); }
        else if (res === 'raced') { raced++; if (DEBUG) console.log(`  · skipped (decided since load): ${label}`); }
        else { ok++; console.log(`  ⚠ escalated but current_step changed under us: ${label} — next run will repair if needed`); await notifyEscalation(db, a, steps, requests, notify); }
      }
    } catch (e) {
      failed++;
      console.error(`  ✗ ${label}: ${e.message}`);
    }
  }
  console.log(`Done — ${ok} applied, ${raced} skipped (state changed since load), ${failed} failed.`);
  return { ok, raced, failed, counts };
}

async function main() {
  if (!URL || !SERVICE) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  const db = safeCreateClient(URL, SERVICE);
  if (!db) die('could not construct a Supabase client.');
  // First, so this run's notices go to the address each person signs in with now. A problem here never holds up an escalation.
  let syncFailed = false;
  try { await syncAccountEmails(db); } catch (err) { syncFailed = true; console.error('x account emails: ' + (err?.message || err)); }
  const { failed } = await runEscalations({ db, send: process.env.RESEND_API_KEY ? postResendWithId : null, appUrl: process.env.MERIDIAN_APP_URL || undefined });
  if (failed || syncFailed) process.exit(1); // let sync-failure-watch.yml surface it
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => die(e.stack || e.message));
