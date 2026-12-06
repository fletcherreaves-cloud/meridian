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

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { planEscalations } from '../src/engine/time-off.js';
import { buildAppNotification } from '../src/engine/app-notifications.js';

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
      .select('id, status, current_step, created_at, time_off_approval_steps(id, request_id, step_order, approver_person_id, escalate_after_hours, decision, decided_at, escalated_at)')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error('load time_off_requests: ' + error.message);
    for (const r of data || []) {
      requests.push({ id: r.id, status: r.status, currentStep: r.current_step, createdAt: r.created_at });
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

// In-app bell notification for the escalation's new approver (2026-12-06, Time Off notification
// dispatch) -- the SAME app_notifications/target_user_ids mechanism src/lib/supabase.js's
// notifyTimeOffEvent() uses for submit/approve/deny, just inserted directly here since this
// script already has its own service-role client and no browser-side supabase.js to import.
// Never throws (console.warn + continue) -- matching this repo's own resend-notify.mjs/webpush-
// notify.mjs convention that a non-critical notification side effect must never fail the real
// escalation write it's attached to. No push/email here, same deliberate scope limit
// notifyTimeOffEvent() documents (TimeOffProfileScreen's own header comment, src/views/
// time-off.js) -- in-app bell only, until a client-callable delivery path for a single named
// person exists on either channel.
async function notifyEscalation(db, a, steps) {
  try {
    const nextStep = steps.find(s => s.requestId === a.requestId && s.stepOrder === a.toStep);
    if (!nextStep?.approverPersonId) return; // graph-only step (no Meridian login) -- nobody to notify
    const row = {
      ...buildAppNotification({
        type: 'time_off', title: 'Time off request escalated to you',
        detail: `A pending request moved to you after no action at step ${a.fromStep}.`,
        link: 'time-off', severity: 'warn', notifyPush: false, notifyEmail: false,
      }),
      target_user_ids: [nextStep.approverPersonId],
    };
    const { error } = await db.from('app_notifications').insert(row);
    if (error) console.warn(`  ⚠ escalation notification insert failed for request ${a.requestId}: ${error.message}`);
  } catch (e) {
    console.warn(`  ⚠ escalation notification threw for request ${a.requestId}: ${e.message}`);
  }
}

async function main() {
  if (!URL || !SERVICE) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  const db = safeCreateClient(URL, SERVICE);
  if (!db) die('could not construct a Supabase client.');

  const now = new Date();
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
        if (res === 'escalated') { ok++; console.log(`  ✓ escalated: ${label}`); await notifyEscalation(db, a, steps); }
        else if (res === 'raced') { raced++; if (DEBUG) console.log(`  · skipped (decided since load): ${label}`); }
        else { ok++; console.log(`  ⚠ escalated but current_step changed under us: ${label} — next run will repair if needed`); await notifyEscalation(db, a, steps); }
      }
    } catch (e) {
      failed++;
      console.error(`  ✗ ${label}: ${e.message}`);
    }
  }
  console.log(`Done — ${ok} applied, ${raced} skipped (state changed since load), ${failed} failed.`);
  if (failed) process.exit(1); // let sync-failure-watch.yml surface it
}

main().catch(e => die(e.stack || e.message));
