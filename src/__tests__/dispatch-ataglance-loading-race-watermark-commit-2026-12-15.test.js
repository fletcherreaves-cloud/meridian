// @vitest-environment happy-dom
// @ts-nocheck
// At-A-Glance home-screen loading-race fix (2026-12-15) — Osei.
//
// THE BUG: every watermark-delta-sync "pilot" stage in App.js's T1/T2 startup loader
// (_stCloudEmailReport, _stQsrsoftActSummary, _stLifelenz, _stQsrMcp, ...) used to persist its
// freshly-computed watermark to localStorage BEFORE its matching
// `setDs(prev => { if (!prev) return prev; ...merge...})` call had any chance to actually land
// in `ds`. `ds` starts `null` and is seeded exactly once, by performFullIDBRestore's own
// `setDs(restoredDs)` call — which fires from a SEPARATE top-level useEffect with NO ordering
// guarantee against this effect's own live network fetches (confirmed directly in App.js:
// _stLifelenz's own 2026-11-21 comment already names this exact cross-effect race for the
// watermark READ side; this is its unfixed WRITE-side twin).
//
// When performFullIDBRestore loses that race, `prev` is null, the updater bails out, and the
// fetched delta is silently dropped from `ds` for the rest of that session — but the watermark
// had ALREADY advanced. Every later delta-sync then asks the server only for rows newer than a
// point that was never actually merged in, so the real data isn't merely stale, it is
// unrecoverable until the source table advances past that watermark again on its own.
//
// Measured live against production Supabase 2026-12-15: sales_ledger_daily and cash_sheet_daily
// both hold a full, current Dec 9-13 dataset (135 rows/27 stores each, mop+kiosk+deliv all
// populated, updated_at as recent as the same day) -- yet the Digital Sales Mix tile read 0% /
// "0 of 27 stores reporting". That is this race, not a missing or wrong data source.
//
// THE FIX: `_commitWatermark(key, value)` is called from INSIDE each setDs updater's success
// path (after the `if (!prev) return prev` guard), never before setDs. The watermark now
// advances if and only if the merge actually committed. These tests assert that mechanism two
// ways: (1) a direct simulation of the exact bug/fix shape using the REAL exported merge
// functions, proving the old order loses data permanently while the new order self-heals; (2) a
// structural guard against the live App.js source so a revert back to the old inline
// `localStorage.setItem` order fails the suite, not just a reimplementation of the idea.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, supabase: null }; // App.js's top-level code must not need a real client to import
});

const {
  mergeEmailReportDelta,
  maxUpdatedAt,
  _commitWatermark,
  SALES_LEDGER_WATERMARK_KEY,
} = await import('../app/App.js');

const row = (loc, dateStr, extra = {}) => ({ loc, date: new Date(dateStr + 'T00:00:00'), updatedAt: dateStr + 'T12:00:00.000Z', ...extra });

// A fake `ds` box that models the real cross-effect race: `ds` starts null (not yet seeded by
// performFullIDBRestore's own setDs(restoredDs)) and is only set non-null once "restore" is
// simulated to land. `_commitWatermark` itself writes to the REAL global `localStorage` (the
// same object it uses in production) so these tests exercise the actual helper, not a stand-in —
// each test clears its own key first since the environment's localStorage persists across tests.
function makeHarness() {
  let ds = null;
  const setDs = (updater) => { ds = updater(ds); };
  const landRestore = (seedDs) => { ds = seedDs; };
  return { localStorage, setDs, landRestore, get ds() { return ds; } };
}

beforeEach(() => {
  localStorage.removeItem(SALES_LEDGER_WATERMARK_KEY);
});

describe('_commitWatermark', () => {
  afterEach(() => { localStorage.removeItem('mf_test_commit_watermark_key'); });

  it('writes the given value under the given key', () => {
    _commitWatermark('mf_test_commit_watermark_key', '2026-12-15T00:00:00.000Z');
    expect(localStorage.getItem('mf_test_commit_watermark_key')).toBe('2026-12-15T00:00:00.000Z');
  });

  it('does nothing when value is falsy (null/undefined/empty) — never clears or no-ops loudly', () => {
    localStorage.setItem('mf_test_commit_watermark_key', 'untouched');
    _commitWatermark('mf_test_commit_watermark_key', null);
    _commitWatermark('mf_test_commit_watermark_key', undefined);
    _commitWatermark('mf_test_commit_watermark_key', '');
    expect(localStorage.getItem('mf_test_commit_watermark_key')).toBe('untouched');
  });

  it('swallows a localStorage write failure instead of throwing (private-mode / quota)', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded'); });
    expect(() => _commitWatermark('mf_test_commit_watermark_key', 'v')).not.toThrow();
    spy.mockRestore();
  });
});

describe('watermark-after-commit race — Digital Sales tile mechanism (sales_ledger_daily)', () => {
  const SINCE = null; // first-ever sync on this device
  const deltaRows = [
    row('10034', '2026-12-09', { mopSales: 1579.42, kioskSales: 691.51 }),
    row('10034', '2026-12-10', { mopSales: 1771.47, kioskSales: 792.66 }),
  ];

  it('OLD order (watermark persisted BEFORE the setDs/prev check) permanently loses the delta when performFullIDBRestore has not landed yet', () => {
    const h = makeHarness();
    // -- ds is still null: performFullIDBRestore's setDs(restoredDs) has NOT landed yet (it is
    // racing a separate useEffect) --
    const newWatermark = maxUpdatedAt(deltaRows, SINCE);
    // This is the bug: advance the watermark unconditionally, exactly as the old code did.
    h.localStorage.setItem(SALES_LEDGER_WATERMARK_KEY, newWatermark);
    h.setDs(prev => {
      if (!prev) return prev; // restore hasn't landed -- bails out, real rows never merged
      return { ...prev, salesLedgerRows: mergeEmailReportDelta(prev.salesLedgerRows, deltaRows, {}) };
    });
    expect(h.ds).toBeNull(); // confirmed: this load never got the digital sales data

    // Restore now lands (the slower of the two racing effects finally resolves) with whatever
    // was in the OPFS snapshot BEFORE this fetch ran -- empty, since this was the first sync.
    h.landRestore({ salesLedgerRows: [] });

    // Next sync attempt (next T1 cycle, or a page reload with the watermark now already
    // advanced): asks the server for only rows newer than `newWatermark` -- which is the
    // newest row that was JUST dropped, so the server has nothing more recent to return.
    const sinceNow = h.localStorage.getItem(SALES_LEDGER_WATERMARK_KEY);
    expect(sinceNow).toBe(newWatermark);
    const nextDeltaFromServer = []; // nothing newer than a watermark that already covers the real data
    h.setDs(prev => {
      if (!prev) return prev;
      return { ...prev, salesLedgerRows: mergeEmailReportDelta(prev.salesLedgerRows, nextDeltaFromServer, {}) };
    });
    // The real Dec 9-13 digital sales rows are gone for good on this device -- this is exactly
    // the measured "still 0% after 80s" symptom: it isn't still loading, it has nothing left to
    // ask for.
    expect(h.ds.salesLedgerRows).toHaveLength(0);
  });

  it('NEW order (watermark committed INSIDE the setDs success path) self-heals once restore lands', () => {
    const h = makeHarness();
    // -- ds is still null: same race, same losing side, this load --
    const newWatermark = maxUpdatedAt(deltaRows, SINCE);
    h.setDs(prev => {
      if (!prev) return prev; // restore hasn't landed -- bails out
      const next = { ...prev, salesLedgerRows: mergeEmailReportDelta(prev.salesLedgerRows, deltaRows, {}) };
      _commitWatermark(SALES_LEDGER_WATERMARK_KEY, newWatermark);
      return next;
    });
    expect(h.ds).toBeNull();
    // Critically: the watermark was NEVER advanced, because the updater's guard bailed out
    // before _commitWatermark ran.
    expect(h.localStorage.getItem(SALES_LEDGER_WATERMARK_KEY)).toBeNull();

    h.landRestore({ salesLedgerRows: [] });

    // Next attempt (same session's retry path, a manual Data Manager "↻ Sync", or the next
    // login) re-asks with `since: null` again -- a full fetch, not a doomed delta -- and this
    // time `prev` is non-null, so the merge actually commits AND the watermark finally advances.
    const sinceNow = h.localStorage.getItem(SALES_LEDGER_WATERMARK_KEY);
    expect(sinceNow).toBeNull();
    h.setDs(prev => {
      if (!prev) return prev;
      const next = { ...prev, salesLedgerRows: mergeEmailReportDelta(prev.salesLedgerRows, deltaRows, {}) };
      _commitWatermark(SALES_LEDGER_WATERMARK_KEY, newWatermark);
      return next;
    });
    expect(h.ds.salesLedgerRows).toHaveLength(2);
    expect(h.ds.salesLedgerRows.find(r => r.date.toISOString().slice(0, 10) === '2026-12-09').mopSales).toBe(1579.42);
    expect(h.localStorage.getItem(SALES_LEDGER_WATERMARK_KEY)).toBe(newWatermark);
  });

  it('on a WINNING race (restore already landed), the new order behaves identically to the old one — no regression on the success path', () => {
    const h = makeHarness();
    h.landRestore({ salesLedgerRows: [] }); // restore wins this time
    const newWatermark = maxUpdatedAt(deltaRows, SINCE);
    h.setDs(prev => {
      if (!prev) return prev;
      const next = { ...prev, salesLedgerRows: mergeEmailReportDelta(prev.salesLedgerRows, deltaRows, {}) };
      _commitWatermark(SALES_LEDGER_WATERMARK_KEY, newWatermark);
      return next;
    });
    expect(h.ds.salesLedgerRows).toHaveLength(2);
    expect(h.localStorage.getItem(SALES_LEDGER_WATERMARK_KEY)).toBe(newWatermark);
  });
});

describe('structural guard — every watermark key is only ever persisted from inside _commitWatermark', () => {
  // Reads the REAL source file, not a reimplementation: if this fix is ever reverted back to
  // persisting a watermark before/outside the setDs updater's success path, this test fails —
  // matching the standing "would this verification still pass if reverted?" bar for a race-
  // condition fix (CLAUDE.md, Dev Rules).
  const SRC = readFileSync(join(process.cwd(), 'src/app/App.js'), 'utf8');

  it('App.js defines the shared _commitWatermark helper', () => {
    expect(SRC).toMatch(/export const _commitWatermark = \(key, value, saved\) => \{/);
  });

  it('no call site writes a *_WATERMARK_KEY to localStorage directly — only _commitWatermark does', () => {
    const lines = SRC.split('\n');
    const offenders = [];
    lines.forEach((line, i) => {
      if (/localStorage\.setItem\(\s*\w*_WATERMARK_KEY/.test(line) && !/_commitWatermark = /.test(line)) {
        offenders.push(`line ${i + 1}: ${line.trim()}`);
      }
    });
    expect(offenders).toEqual([]);
  });

  it('every *_WATERMARK_KEY constant is committed via _commitWatermark somewhere in App.js', () => {
    const keyConsts = [...SRC.matchAll(/^export const (\w*_WATERMARK_KEY) = /gm)].map(m => m[1]);
    expect(keyConsts.length).toBeGreaterThanOrEqual(13); // every pilot's key constant, sanity floor
    const uncommitted = keyConsts.filter(k => !new RegExp(`_commitWatermark\\(${k}\\b`).test(SRC));
    expect(uncommitted).toEqual([]);
  });
});
