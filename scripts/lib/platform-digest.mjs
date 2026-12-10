// scripts/lib/platform-digest.mjs — aggregation logic for the Weekly Platform Digest
// (memory/project-weekly-platform-digest.md). Read-only against existing tables; this file
// computes SUMMARIES only (worst streams, a week's crash count + top error, least-used panels)
// — it writes nothing. Each exported function is independently testable: the stream-health one
// takes an injected `fetchLatest` (no real Supabase needed), the other two take a `supabase`
// client (real or a test fake) and degrade to `null`/a safe default on any error, including a
// table that doesn't exist yet, exactly like every other loader in this repo.

import { STREAMS } from '../../src/engine/stream-freshness.js';
import { PULL_REGISTRY } from './scheduled-pull-registry.mjs';
import { checkStream } from '../scheduled-pull-watchdog.mjs';

function isMissingTable(error) {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205' || /relation .* does not exist/i.test(error.message || ''));
}

// ── Stream Health ─────────────────────────────────────────────────────────────────────────────
// Reuses checkStream() from scheduled-pull-watchdog.mjs verbatim — the SAME staleness math the
// watchdog itself uses to decide whether to retrigger a workflow — with `dryRun: true`, which
// (read directly in that file) returns before any GitHub API call is made, so no token/owner/repo
// is needed here. This is deliberately NOT a second staleness computation: Stream Health (the
// in-app panel), the watchdog, and this digest all read the one real verdict.
//
// `fetchLatest(registryEntry, now) => Promise<dateStr|null>` — inject a stub in tests; the real
// caller (scripts/weekly-platform-digest-send.mjs) curries scheduled-pull-watchdog.mjs's own
// fetchLatestDate(supabase, ...) so this function never needs a Supabase client directly.
export async function collectStreamHealthSummary(fetchLatest, now = new Date()) {
  const results = [];
  for (const key of Object.keys(PULL_REGISTRY)) {
    const r = await checkStream(key, { fetchLatest, now, dryRun: true });
    if (r.action === 'paused' || r.action === 'unknown-stream') continue;
    results.push(r);
  }
  results.sort((a, b) => (b.staleHours ?? 0) - (a.staleHours ?? 0));
  const staleCount = results.filter(r => r.isStale).length;
  const pausedCount = Object.keys(PULL_REGISTRY)
    .filter(key => STREAMS.find(s => s.key === key)?.paused).length;
  return { results, staleCount, okCount: results.length - staleCount, pausedCount, totalChecked: results.length };
}

// ── Crash reports (runtime_error_reports) ─────────────────────────────────────────────────────
// `occurrence_count` is a LIFETIME dedup counter (one row per distinct bug, bumped on every
// re-occurrence — see supabase/schema-runtime-error-reports.sql), not a per-week count. There is
// no per-occurrence log to sum over a window, so "this week" is scoped the only way the schema
// actually supports: which distinct bugs were SEEN at least once in the window (last_seen_at),
// and among those, which has the highest lifetime occurrence_count — a reasonable "most
// frequent, active this week" proxy, not an exact weekly tally. Returns null (section omitted,
// not a placeholder) when the table doesn't exist yet or the client is unavailable.
export async function summarizeCrashReports(supabase, sinceISO) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('runtime_error_reports')
    .select('message,panel,occurrence_count,last_seen_at')
    .gte('last_seen_at', sinceISO)
    .order('occurrence_count', { ascending: false });
  if (error) {
    if (!isMissingTable(error)) console.warn('[platform-digest] summarizeCrashReports:', error.message);
    return null;
  }
  const rows = data || [];
  if (!rows.length) return { count: 0, topError: null };
  const top = rows[0];
  return {
    count: rows.length,
    topError: { message: top.message, panel: top.panel, occurrenceCount: top.occurrence_count },
  };
}

// ── Least-used panels (app_panel_sessions — a separate, in-flight PR as of this writing) ──────
// Column names (`panel_id`, `opened_at`) are a best-effort guess at a table this digest does NOT
// own and may not exist yet. Deliberately maximally defensive: ANY error — missing table, OR a
// real table whose columns don't match this guess — omits the section silently (a warning on
// stderr only, never a thrown error and never a placeholder claiming data that isn't there). If
// the real table lands with different column names, update the two strings below; nothing else
// in the digest depends on this function returning non-null.
export async function summarizeLeastUsedPanels(supabase, { sinceISO, limit = 5 } = {}) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('app_panel_sessions')
    .select('panel_id,opened_at')
    .gte('opened_at', sinceISO)
    .limit(5000);
  if (error) {
    if (!isMissingTable(error)) {
      console.warn('[platform-digest] app_panel_sessions query did not match the expected shape (panel_id/opened_at) — omitting least-used-panels section:', error.message);
    }
    return null;
  }
  const rows = data || [];
  if (!rows.length) return { rows: [] };
  const counts = new Map();
  for (const r of rows) {
    const key = r.panel_id || 'unknown';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => a[1] - b[1]).slice(0, limit);
  return { rows: sorted.map(([panel, count]) => ({ panel, count })) };
}
