#!/usr/bin/env node
// scripts/sage-run.mjs — SAGE scheduled-prompt runner (Phase 2)
// Runs in GitHub Actions on an hourly cron. For each ENABLED saved prompt whose
// schedule matches the current UTC hour (and day-of-week, for weekly prompts) and
// that hasn't already run this hour, it invokes the sage-chat Edge Function and
// stores the answer in sage_prompt_runs (surfaced by the At-A-Glance "Scheduled
// Runs" tile).
//
// 2026-12-15 (owner security ask): this runner no longer signs in as a human account.
//   BEFORE: signed in a real Supabase user (SAGE_RUNNER_EMAIL / SAGE_RUNNER_PASSWORD GitHub secrets)
//           and sent that user's JWT + a client-built system prompt to sage-chat; every scheduled
//           prompt ran with that one account's access, whatever the prompt's owner could see.
//   NOW:    sends a single-purpose machine credential (SAGE_RUNNER_TOKEN) in the x-sage-runner-token
//           header and ONLY the prompt's id. sage-chat looks the prompt up itself, runs its saved text
//           READ-ONLY, under the access of the prompt's OWNER (their role + accessible_locs, never wider),
//           and builds the system prompt on the server. Nothing in this script supplies a prompt, a role
//           or a store scope. See memory/finding-sage-runner-token-2026-12-15.md.
//   The runner still reads sage_prompts and writes sage_prompt_runs / sage_prompts.last_run_at itself,
//   through the service-role key (those tables are service-role-write-only).
//
// Required env vars:
//   VITE_SUPABASE_URL          — Supabase project URL
//   SUPABASE_SERVICE_ROLE_KEY  — service role key (reads sage_prompts; writes sage_prompt_runs/last_run_at)
//   SAGE_RUNNER_TOKEN          — shared secret; must equal the sage-chat edge-function secret of the same name
// Optional:
//   SAGE_RUN_FORCE=1           — run every enabled prompt now, ignoring the schedule match
//   SAGE_RUN_DEBUG=1           — verbose logging

import { createClient } from '@supabase/supabase-js';
import { fileURLToPath } from 'node:url';

export const RUNNER_HEADER = 'x-sage-runner-token';

function die(msg) { console.error('✗ ' + msg); process.exit(1); }

// ── Which enabled prompts are due this UTC hour (pure; unit-tested) ──
export function selectDuePrompts(prompts, now, force = false) {
  const hour = now.getUTCHours();
  const dow  = now.getUTCDay();                 // 0=Sun..6=Sat
  const topOfHour = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0));
  return (prompts || []).filter(p => {
    if (force) return true;
    if (p.schedule_hour !== hour) return false;
    if ((p.schedule_freq || 'daily') === 'weekly' && p.schedule_dow !== dow) return false;
    if (p.last_run_at && new Date(p.last_run_at) >= topOfHour) return false; // already ran this hour
    return true;
  });
}

// ── SSE call to the sage-chat Edge Function, returns the concatenated answer ──
// Sends the machine credential and the prompt ID only -- never prompt text, a system prompt, a role or a scope.
export async function callSage({ url, token, promptId, debug = false, fetchImpl = fetch }) {
  const res = await fetchImpl(`${url}/functions/v1/sage-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [RUNNER_HEADER]: token },
    body: JSON.stringify({ scheduledPromptId: promptId }),
  });
  if (!res.ok) throw new Error(`sage-chat HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let full = '';
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        if (typeof obj.text === 'string') full += obj.text;
        else if (obj.error) throw new Error(obj.error);
        else if (obj.status && debug) console.log('  · ' + obj.status);
      } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
    }
  }
  return full.trim();
}

async function main() {
  const URL      = process.env.VITE_SUPABASE_URL;
  const SERVICE  = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const TOKEN    = process.env.SAGE_RUNNER_TOKEN;
  const FORCE    = process.env.SAGE_RUN_FORCE === '1';
  const DEBUG    = process.env.SAGE_RUN_DEBUG === '1';
  if (!URL || !SERVICE) die('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  if (!TOKEN) die('SAGE_RUNNER_TOKEN is required (the single-purpose credential sage-chat accepts for scheduled runs).');

  const db = createClient(URL, SERVICE, { auth: { persistSession: false } });
  const now = new Date();

  const { data: prompts, error } = await db.from('sage_prompts').select('*').eq('schedule_enabled', true);
  if (error) die('load sage_prompts: ' + error.message);
  if (!prompts || !prompts.length) { console.log('No enabled scheduled prompts. Done.'); return; }

  const due = selectDuePrompts(prompts, now, FORCE);
  console.log(`SAGE runner · ${now.toISOString()} · ${prompts.length} enabled, ${due.length} due this hour${FORCE ? ' (FORCE)' : ''}.`);
  if (!due.length) return;

  let ok = 0, failed = 0;
  for (const p of due) {
    try {
      console.log(`▶ ${p.title}`);
      const answer = await callSage({ url: URL, token: TOKEN, promptId: p.id, debug: DEBUG });
      await db.from('sage_prompt_runs').insert({ prompt_id: p.id, title: p.title, ok: true, result_md: answer });
      await db.from('sage_prompts').update({ last_run_at: now.toISOString() }).eq('id', p.id);
      ok++;
    } catch (e) {
      console.error(`  ✗ ${p.title}: ${e.message}`);
      await db.from('sage_prompt_runs').insert({ prompt_id: p.id, title: p.title, ok: false, error: String(e.message).slice(0, 500) });
      await db.from('sage_prompts').update({ last_run_at: now.toISOString() }).eq('id', p.id);
      failed++;
    }
  }
  console.log(`Done — ${ok} ok, ${failed} failed.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => die(e.stack || e.message));
}
