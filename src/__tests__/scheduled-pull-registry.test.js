// @ts-nocheck
// Dispatch #210 -- guards scripts/lib/scheduled-pull-registry.mjs against drifting apart
// from src/engine/stream-freshness.js's STREAMS (the actual source of truth for which
// streams are critical). Same shape as sync-failure-watch.test.js's own two-directional
// guard: every STREAMS key must have a registry entry, and every registry entry must
// point at a real workflow file, or the watchdog silently covers the wrong set.
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { STREAMS } from '../engine/stream-freshness.js';
import { PULL_REGISTRY } from '../../scripts/lib/scheduled-pull-registry.mjs';

describe('scheduled-pull-registry.mjs stays in step with stream-freshness.js STREAMS', () => {
  it('every STREAMS key has a registry entry', () => {
    // noPullWatch streams (opsSales) are deliberately NOT watched by the pull watchdog -- see the flag's comment in stream-freshness.js.
    // retired streams (archive/qsrsoft-login-pulls/, 2026-12-17) have no workflow left to watch and must NOT have an entry.
    const missing = STREAMS.filter(s => !s.noPullWatch && !s.retired).map(s => s.key).filter(k => !(k in PULL_REGISTRY));
    expect(missing,
      'STREAMS has a key with no scheduled-pull-registry.mjs entry -- the watchdog would ' +
      'silently skip checking it. Add a { table, dateCol, workflowFile } entry.',
    ).toEqual([]);
  });

  it('a noPullWatch stream is exactly opsSales and has NO registry entry (the watchdog would dispatch a workflow that cannot fix a missed owner upload)', () => {
    expect(STREAMS.filter(s => s.noPullWatch).map(s => s.key)).toEqual(['opsSales']);
    expect('opsSales' in PULL_REGISTRY).toBe(false);
  });

  it('a retired stream (QSRSoft login pull archived 2026-12-17) has NO registry entry and reads as paused/retired', () => {
    const retired = STREAMS.filter(s => s.retired);
    expect(retired.length).toBeGreaterThan(0);
    for (const s of retired) {
      expect(s.key in PULL_REGISTRY, `${s.key} is retired but still in PULL_REGISTRY`).toBe(false);
      expect(s.paused, `${s.key} is retired so must stay paused:true`).toBe(true);
      expect(s.retired).toBe('2026-12-17');
      expect(s.pausedReason).toMatch(/^Retired 2026-12-17: QSRSoft login pulls stopped per QSRSoft's security notice/);
    }
  });

  it('the registry lists no key that is not in STREAMS (no phantom coverage)', () => {
    const phantom = Object.keys(PULL_REGISTRY).filter(k => !STREAMS.some(s => s.key === k));
    expect(phantom,
      'scheduled-pull-registry.mjs has an entry for a key STREAMS does not carry -- either ' +
      'STREAMS dropped a stream (remove the registry entry too) or this is a typo.',
    ).toEqual([]);
  });

  it('every registry entry names a real workflow file', () => {
    const DIR = join(process.cwd(), '.github', 'workflows');
    const missing = Object.entries(PULL_REGISTRY)
      .filter(([, v]) => !existsSync(join(DIR, v.workflowFile)))
      .map(([k, v]) => `${k} -> ${v.workflowFile}`);
    expect(missing,
      'A PULL_REGISTRY entry names a workflow file that does not exist -- the watchdog\'s ' +
      'workflow_dispatch retrigger would 404.',
    ).toEqual([]);
  });

  it('every registry entry has table/dateCol/workflowFile', () => {
    const bad = Object.entries(PULL_REGISTRY)
      .filter(([, v]) => !v.table || !v.dateCol || !v.workflowFile)
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('sanity: finds a non-trivial number of streams (guards against a broken import)', () => {
    expect(STREAMS.length).toBeGreaterThanOrEqual(9);
    expect(Object.keys(PULL_REGISTRY).length).toBe(STREAMS.filter(s => !s.noPullWatch && !s.retired).length);
  });

  // QSRSoft Operator Security Notice compliance pause (2026-11-16) -- STREAMS' `paused` flag
  // is the one scheduled-pull-watchdog.mjs's checkStream() actually reads, but
  // PULL_REGISTRY mirrors it too (see that file's own comment), and the two must never
  // disagree -- a key paused in one file but not the other means either the watchdog still
  // retriggers a workflow the owner deliberately silenced, or a live stream is wrongly
  // hidden as paused. See memory/finding-qsrsoft-security-notice-2026-11-16.md.
  it('every STREAMS/PULL_REGISTRY pair agrees on `paused`', () => {
    const disagreements = STREAMS
      .filter(s => !s.retired && Boolean(s.paused) !== Boolean(PULL_REGISTRY[s.key]?.paused))
      .map(s => `${s.key}: STREAMS.paused=${Boolean(s.paused)} vs PULL_REGISTRY.paused=${Boolean(PULL_REGISTRY[s.key]?.paused)}`);
    expect(disagreements).toEqual([]);
  });

  // 🔴 2026-11-30 — `lifelenz_schedule`'s `date` column is a forward-looking schedule date
  // (every successful pull re-writes a 30-day-forward window), so a plain `order by date desc
  // limit 1` (even clamped to <=today) always finds a row dated "today" regardless of whether
  // the pull has actually run today -- the exact live incident that let the 2026-11-30
  // GitHub-schedule no-show go completely undetected (see this file's own header comment for
  // the measurement). `updated_at` is the one column immune to that skew, and `clampToToday` is
  // now meaningless for it (a write timestamp carries no forward-dated-row problem to clamp
  // away). Pinned here so a future edit can't silently revert to the broken `date` column.
  it('lifelenz reads updated_at, not the self-refilling forward-schedule date column', () => {
    expect(PULL_REGISTRY.lifelenz.dateCol).toBe('updated_at');
    expect(PULL_REGISTRY.lifelenz.clampToToday).toBeFalsy();
  });

  // 🔴 2026-12-13 -- lifelenzDar's dateCol used to be `dt`, a day-granularity business-date
  // column. Combined with this stream's hourly cadence (4h threshold), reading `dt` made
  // computeStalenessFromHours() report >4h "stale" for ~20 of every 24 hours even when the
  // pull was running exactly on schedule -- a false-positive machine that buried the one
  // real ~8-day outage (2026-12-02 -> 2026-12-10) inside 500+ noise comments on GitHub issue
  // #2114, since scheduled-pull-watchdog.mjs only retriggers once per incident and then just
  // comments forever. `updated_at` is a real timestamptz the pull script sets on every write.
  // See memory/finding-lifelenz-dar-watchdog-datecol-2026-12-13.md.
  it('lifelenzDar reads updated_at, not the day-granularity dt business-date column', () => {
    expect(PULL_REGISTRY.lifelenzDar.dateCol).toBe('updated_at');
  });
});
