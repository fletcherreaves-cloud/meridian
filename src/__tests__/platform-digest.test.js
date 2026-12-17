// @ts-nocheck
// scripts/lib/platform-digest.mjs — stream-health rollup (reuses scheduled-pull-watchdog.mjs's
// REAL checkStream(), only injecting a fake fetchLatest — no real Supabase, no GitHub calls) and
// the crash-report / panel-usage summarizers (fed a minimal fake Supabase query-builder chain).
import { describe, it, expect } from 'vitest';
import { PULL_REGISTRY } from '../../scripts/lib/scheduled-pull-registry.mjs';
import { collectStreamHealthSummary, summarizeCrashReports, summarizeLeastUsedPanels } from '../../scripts/lib/platform-digest.mjs';

const NOW = new Date('2026-12-10T15:00:00Z');

describe('collectStreamHealthSummary', () => {
  it('every non-paused stream reads stale when fetchLatest returns a date far in the past, sorted worst-first', async () => {
    const fetchLatest = async () => '2026-01-01';
    const r = await collectStreamHealthSummary(fetchLatest, NOW);
    expect(r.totalChecked).toBeGreaterThan(0);
    expect(r.staleCount).toBe(r.totalChecked); // everything non-paused is ancient -> all stale
    expect(r.okCount).toBe(0);
    // The QSRSoft login streams (dar/fob/ops*/...) were retired 2026-12-17: they have no registry
    // entry any more, so nothing is checked or counted as paused for them.
    expect(r.pausedCount).toBe(0);
    expect(r.totalChecked + r.pausedCount).toBeLessThanOrEqual(Object.keys(PULL_REGISTRY).length);
    // Sorted worst (highest staleHours) first.
    for (let i = 1; i < r.results.length; i++) {
      expect(r.results[i - 1].staleHours).toBeGreaterThanOrEqual(r.results[i].staleHours);
    }
  });

  it('every non-paused stream reads fresh when fetchLatest returns "right now"', async () => {
    const fetchLatest = async () => NOW.toISOString();
    const r = await collectStreamHealthSummary(fetchLatest, NOW);
    expect(r.staleCount).toBe(0);
    expect(r.okCount).toBe(r.totalChecked);
  });

  it('a fetchLatest that finds no row at all (null) reads as maximally stale, not crashing', async () => {
    const fetchLatest = async () => null;
    const r = await collectStreamHealthSummary(fetchLatest, NOW);
    expect(r.staleCount).toBe(r.totalChecked);
    expect(r.results[0].staleHours).toBe(Infinity);
  });
});

// ── Minimal fake Supabase query-builder chain — only the methods platform-digest.mjs's own
// queries actually call, each returning `this` until the final method resolves a promise. ──
function fakeSupabase({ data = null, error = null } = {}) {
  const builder = {
    select: () => builder,
    gte: () => builder,
    order: () => Promise.resolve({ data, error }),
    limit: () => Promise.resolve({ data, error }),
  };
  return { from: () => builder };
}

function missingTableError() {
  return { code: 'PGRST205', message: 'Could not find the table public.whatever in the schema cache' };
}

describe('summarizeCrashReports', () => {
  const since = '2026-12-03T00:00:00.000Z';

  it('returns null when no Supabase client is available', async () => {
    expect(await summarizeCrashReports(null, since)).toBeNull();
  });

  it('returns null (section omitted) when the table does not exist yet', async () => {
    const sb = fakeSupabase({ error: missingTableError() });
    expect(await summarizeCrashReports(sb, since)).toBeNull();
  });

  it('returns {count:0, topError:null} when the table exists but nothing fired this week', async () => {
    const sb = fakeSupabase({ data: [] });
    expect(await summarizeCrashReports(sb, since)).toEqual({ count: 0, topError: null });
  });

  it('reports the real count and the highest-occurrence row as the top error', async () => {
    const rows = [
      { message: 'TypeError: x is undefined', panel: 'labor-tools', occurrence_count: 42, last_seen_at: '2026-12-09T00:00:00Z' },
      { message: 'ReferenceError: y', panel: 'signals', occurrence_count: 3, last_seen_at: '2026-12-08T00:00:00Z' },
    ];
    const sb = fakeSupabase({ data: rows });
    const r = await summarizeCrashReports(sb, since);
    expect(r.count).toBe(2);
    expect(r.topError).toEqual({ message: 'TypeError: x is undefined', panel: 'labor-tools', occurrenceCount: 42 });
  });
});

describe('summarizeLeastUsedPanels', () => {
  const sinceISO = '2026-12-03T00:00:00.000Z';

  it('returns null when no Supabase client is available', async () => {
    expect(await summarizeLeastUsedPanels(null, { sinceISO })).toBeNull();
  });

  it('returns null (section omitted gracefully) when app_panel_sessions does not exist yet', async () => {
    const sb = fakeSupabase({ error: missingTableError() });
    expect(await summarizeLeastUsedPanels(sb, { sinceISO })).toBeNull();
  });

  it('returns null (omitted) on any other query error too, e.g. a column-shape mismatch', async () => {
    const sb = fakeSupabase({ error: { code: '42703', message: 'column "panel_id" does not exist' } });
    expect(await summarizeLeastUsedPanels(sb, { sinceISO })).toBeNull();
  });

  it('returns {rows:[]} when the table exists but has no sessions logged yet', async () => {
    const sb = fakeSupabase({ data: [] });
    expect(await summarizeLeastUsedPanels(sb, { sinceISO })).toEqual({ rows: [] });
  });

  it('counts sessions per panel and returns the LEAST-used ones first, capped at the limit', async () => {
    const rows = [
      ...Array(10).fill({ panel_id: 'at-a-glance' }),
      ...Array(1).fill({ panel_id: 'rarely-opened' }),
      ...Array(3).fill({ panel_id: 'signals' }),
    ];
    const sb = fakeSupabase({ data: rows });
    const r = await summarizeLeastUsedPanels(sb, { sinceISO, limit: 2 });
    expect(r.rows).toEqual([
      { panel: 'rarely-opened', count: 1 },
      { panel: 'signals', count: 3 },
    ]);
  });
});
