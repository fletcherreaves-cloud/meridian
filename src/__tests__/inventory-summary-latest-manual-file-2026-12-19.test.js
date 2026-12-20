// @ts-nocheck
// Owner ruling 2026-12-19: when a (store, month) has a manual Inventory Summary file, readers use only the newest
// manual file for it. Old rows from the retired automatic pull (items the file doesn't carry) and rows from an
// earlier, shorter manual file no longer inflate period totals. Rows are NOT deleted; this is read-side.
// Shapes mirror live rows measured 2026-12-19 (store 3708 Nov: 44 auto rows ending 11-04/11-15 + 276 manual 11-01..11-30).
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { preferLatestManualFile } from '../lib/inventory-summary-map.js';

const row = (loc, period, wrin, source, rng, start_inv = 1, cost = 1) =>
  ({ loc, period, wrin, source, rng, start_inv, cost, descr: wrin, cls: 'Food', updated_at: '2026-12-19T00:00:00Z' });

const ROWS = [
  // 3708 Nov: auto leftovers (one is the same item under an older WRIN) + the full-month manual file
  row('0003708', '2026-11', '00223-567', 'auto', '2026-11-01..2026-11-15', 100),
  row('0003708', '2026-11', '19647-000', 'auto', '2026-11-01..2026-11-04', 50),
  row('0003708', '2026-11', '00223-058', 'manual', '2026-11-01..2026-11-30', 40),
  row('0003708', '2026-11', '19647-002', 'manual', '2026-11-01..2026-11-30', 30),
  // 3708 Dec: an earlier Dec 1-17 file plus a month-end file that lacks one of its items
  row('0003708', '2026-12', 'A', 'manual', '2026-12-01..2026-12-17', 7),
  row('0003708', '2026-12', 'B', 'manual', '2026-12-01..2026-12-31', 9),
  // a store-month with no manual file stays exactly as it was
  row('0006838', '2026-11', 'X', 'auto', '2026-11-01..2026-11-15', 11),
];

describe('preferLatestManualFile', () => {
  it('keeps only the newest manual file for a store-month that has one', () => {
    const out = preferLatestManualFile(ROWS);
    const nov = out.filter(r => r.loc === '0003708' && r.period === '2026-11').map(r => r.wrin).sort();
    expect(nov).toEqual(['00223-058', '19647-002']);
    const dec = out.filter(r => r.loc === '0003708' && r.period === '2026-12').map(r => r.wrin);
    expect(dec).toEqual(['B']);
  });
  it('leaves store-months with no manual rows untouched, and handles empty input', () => {
    expect(preferLatestManualFile(ROWS).filter(r => r.loc === '0006838')).toHaveLength(1);
    expect(preferLatestManualFile([])).toEqual([]);
    expect(preferLatestManualFile(null)).toEqual([]);
    const autoOnly = ROWS.filter(r => r.source === 'auto');
    expect(preferLatestManualFile(autoOnly)).toBe(autoOnly);
  });
});

// Call-site test: the real loader must apply the rule (a revert of the wiring fails this).
const H = vi.hoisted(() => ({ rows: [] }));
vi.mock('@supabase/supabase-js', () => {
  const query = () => {
    const q = {
      _period: null,
      select() { return q; },
      range(from, to) { q._from = from; q._to = to; return q; },
      eq(col, v) { if (col === 'period') q._period = v; return q; },
      then(res, rej) {
        const all = H.rows.filter(r => !q._period || r.period === q._period);
        return Promise.resolve({ data: all.slice(q._from || 0, (q._to ?? all.length) + 1), error: null }).then(res, rej);
      },
    };
    return q;
  };
  const client = { from: () => query(), auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) }, rpc: async () => ({ data: null, error: null }) };
  return { createClient: () => client };
});

describe('loadQsrInventorySummary applies the rule', () => {
  let lib;
  beforeAll(async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon');
    H.rows = ROWS;
    lib = await import('../lib/supabase.js');
  });
  it('3708 November sums only the manual file (no auto leftovers, no double-counted item)', async () => {
    const rows = await lib.loadQsrInventorySummary({ period: '2026-11' });
    const s3708 = rows.filter(r => r.loc === '0003708');
    expect(s3708.map(r => r.wrin).sort()).toEqual(['00223-058', '19647-002']);
    expect(s3708.every(r => r.source === 'manual')).toBe(true);
    expect(s3708.reduce((a, r) => a + r.startInv * r.cost, 0)).toBe(70);
    expect(rows.filter(r => r.loc === '0006838')).toHaveLength(1);
  });
  it('December keeps only the month-end file', async () => {
    const rows = await lib.loadQsrInventorySummary({ period: '2026-12' });
    expect(rows.map(r => r.wrin)).toEqual(['B']);
  });
});
