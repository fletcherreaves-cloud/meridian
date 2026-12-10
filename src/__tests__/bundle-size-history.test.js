// @ts-nocheck
// scripts/lib/bundle-size-history.mjs — the committed weekly bundle-size log: read/append (real
// temp-file I/O, scoped to the OS tmp dir) + the pure trend summarizer.
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, appendFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { readBundleSizeHistory, appendBundleSizeEntry, summarizeBundleTrend } from '../../scripts/lib/bundle-size-history.mjs';

let dir;
afterEach(() => { if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; } });

function tmpLogPath() {
  dir = mkdtempSync(join(tmpdir(), 'bundle-size-history-test-'));
  return join(dir, 'bundle-size-history.jsonl');
}

describe('readBundleSizeHistory', () => {
  it('returns [] for a file that does not exist yet (first-ever run)', () => {
    expect(readBundleSizeHistory(join(tmpdir(), 'definitely-does-not-exist-12345.jsonl'))).toEqual([]);
  });

  it('reads back entries in order, oldest first, skipping a malformed line', () => {
    const path = tmpLogPath();
    appendBundleSizeEntry(path, { date: '2026-12-01', eagerKB: 780, entryKB: 400, budgetKB: 850, buildId: 'aaa' });
    appendBundleSizeEntry(path, { date: '2026-12-08', eagerKB: 786.6, entryKB: 402, budgetKB: 850, buildId: 'bbb' });
    const history = readBundleSizeHistory(path);
    expect(history).toHaveLength(2);
    expect(history[0].date).toBe('2026-12-01');
    expect(history[1].date).toBe('2026-12-08');
  });

  it('tolerates a half-written/malformed line without throwing or dropping the valid ones', () => {
    const path = tmpLogPath();
    appendBundleSizeEntry(path, { date: '2026-12-01', eagerKB: 780, budgetKB: 850 });
    appendFileSync(path, 'not valid json\n');
    appendBundleSizeEntry(path, { date: '2026-12-08', eagerKB: 786, budgetKB: 850 });
    const history = readBundleSizeHistory(path);
    expect(history).toHaveLength(2);
  });
});

describe('summarizeBundleTrend', () => {
  it('returns null for an empty history (nothing recorded yet)', () => {
    expect(summarizeBundleTrend([])).toBeNull();
  });

  it('ok severity when headroom is healthy and growth is small', () => {
    const history = [
      { date: '2026-11-10', eagerKB: 700, budgetKB: 850 },
      { date: '2026-12-08', eagerKB: 704, budgetKB: 850 },
    ];
    const r = summarizeBundleTrend(history);
    expect(r.severity).toBe('ok');
    expect(r.headroomKB).toBeCloseTo(146, 5);
    expect(r.deltaKB).toBeCloseTo(4, 5);
  });

  it('warn severity when headroom drops under the warn threshold even without big growth', () => {
    const history = [
      { date: '2026-11-10', eagerKB: 760, budgetKB: 850 },
      { date: '2026-12-08', eagerKB: 775, budgetKB: 850 }, // 75 KB headroom < default 100 KB warn
    ];
    const r = summarizeBundleTrend(history);
    expect(r.severity).toBe('warn');
  });

  it('warn severity when the chunk crept up meaningfully even with plenty of headroom left', () => {
    const history = [
      { date: '2026-11-10', eagerKB: 600, budgetKB: 850 },
      { date: '2026-12-08', eagerKB: 620, budgetKB: 850 }, // +20 KB >= default 15 KB creep-warn, headroom is huge
    ];
    const r = summarizeBundleTrend(history);
    expect(r.severity).toBe('warn');
  });

  it('crit severity once headroom collapses near/at/over the budget', () => {
    const history = [
      { date: '2026-11-10', eagerKB: 786, budgetKB: 850 },
      { date: '2026-12-08', eagerKB: 848, budgetKB: 850 },
    ];
    const r = summarizeBundleTrend(history);
    expect(r.severity).toBe('crit');
  });
});
