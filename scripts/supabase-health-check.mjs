#!/usr/bin/env node
// scripts/supabase-health-check.mjs — real Supabase-reachability probe (2026-12-11).
//
// WHY THIS EXISTS: on 2026-12-11 the owner's Supabase Pro Plan spend cap was hit, and the
// project's own Fair Use Policy throttle made every service-role query that touched a real
// table hang for 10s+ with a Cloudflare 522 — while the bare REST edge endpoint still answered
// fine. From the outside this looked exactly like "Supabase is down." Nothing in the app or its
// monitoring caught it; it was found by hand, mid-investigation, with a manual curl. See
// memory/finding-supabase-spend-cap-outage-and-resilience-2026-12-11.md for the full repro.
//
// This is NOT a data pull and is deliberately kept separate from src/engine/stream-freshness.js
// (which answers "is the DATA current", not "is the DATABASE reachable right now"). The actual
// bounded-timeout probe + classification logic lives in src/engine/supabase-health.js, reused
// here and by anything else that wants the same verdict (none yet) — this script is just the
// scheduled runner + the write-back of its result.
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Exit code: 1 when the probe itself classifies 'unreachable' (so .github/workflows/
// supabase-health-check.yml fails loudly and sync-failure-watch.yml's existing mechanism picks
// it up — see CLAUDE.md's "adding a new automated pull" checklist, applied here even though
// this isn't a pull). 0 for 'healthy' or 'degraded' — a slow-but-answering database is a yellow
// flag worth logging and surfacing in-app, not a GitHub-issue-worthy failure on its own.

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { checkSupabaseHealth, HEALTH_CHECK_TABLE, HEALTH_CHECK_TIMEOUT_MS, HEALTHY_MS, withBoundedTimeout } from '../src/engine/supabase-health.js';

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

/**
 * Runs the probe and best-effort records the result to supabase_health_checks. Exported so
 * tests can exercise the real control flow (probe result -> write attempt -> what gets
 * returned) against a mocked client, instead of only unit-testing checkSupabaseHealth in
 * isolation — the same "would this still pass if the write-back were deleted" bar CLAUDE.md's
 * Dev Rules ask for.
 *
 * The write is deliberately best-effort and never escalates its own failure into the return
 * value's exit-worthiness: during a REAL outage this upsert can itself hang/fail (the exact
 * 2026-12-11 shape — every table-touching query hung, writes included), and the probe's own
 * result already carries the true state. A failed write just means the heartbeat row goes
 * stale, which is itself visible in-app (see supabase_health_checks.checked_at's own comment).
 */
export async function runHealthCheck(client, { table = HEALTH_CHECK_TABLE, timeoutMs = HEALTH_CHECK_TIMEOUT_MS } = {}) {
  const result = await checkSupabaseHealth(client, { table, timeoutMs });
  let writeError = null;
  if (client) {
    try {
      const { error } = await withBoundedTimeout(
        client.from('supabase_health_checks').upsert({
          id: 'latest',
          status: result.status,
          latency_ms: result.latencyMs,
          probe_table: table,
          error: result.error,
          checked_at: result.checkedAt.toISOString(),
        }, { onConflict: 'id' }),
        timeoutMs,
      );
      if (error) writeError = error.message || String(error);
    } catch (e) {
      writeError = (e && e.message) || String(e);
    }
  } else {
    writeError = 'no Supabase client configured — nothing to write to';
  }
  return { result, writeError };
}

async function main() {
  const { result, writeError } = await runHealthCheck(supabase);

  console.log(
    `[supabase-health] probe(${HEALTH_CHECK_TABLE}) -> ${result.status}` +
    (result.latencyMs != null ? ` (${result.latencyMs}ms)` : '') +
    (result.error ? ` — ${result.error}` : ''),
  );
  if (writeError) {
    console.warn(`[supabase-health] could not record result to supabase_health_checks: ${writeError}`);
  } else {
    console.log('[supabase-health] result recorded to supabase_health_checks.');
  }

  if (result.status === 'unreachable') {
    console.error(
      `[supabase-health] UNREACHABLE — ${result.error || 'no response'}. This is the same hang/` +
      `522 symptom measured live on 2026-12-11 (Supabase Pro Plan spend-cap throttle looked ` +
      `identical to a platform outage) — check the owner's Supabase usage/billing dashboard ` +
      `first, before assuming a genuine platform outage. See memory/finding-supabase-spend-cap-` +
      `outage-and-resilience-2026-12-11.md.`,
    );
    process.exit(1);
  }
  if (result.status === 'degraded') {
    console.warn(`[supabase-health] degraded — responded in ${result.latencyMs}ms (healthy bar is <=${HEALTHY_MS}ms). Not failing the run for this alone.`);
  } else {
    console.log(`[supabase-health] healthy — responded in ${result.latencyMs}ms.`);
  }
}

// CLI-run guard — matches every other script in this repo (check-data-completeness.mjs,
// qsrsoft-onhand-pull.mjs, etc.): lets test files import the exports above without also firing
// a live run (and its process.exit calls) on import.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[supabase-health] FATAL:', err); process.exit(1); });
}
