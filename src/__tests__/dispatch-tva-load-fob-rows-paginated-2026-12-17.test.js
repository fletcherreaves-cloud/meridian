// @ts-nocheck
// TvA audit fix #2 (2026-12-17): loadFobRows used a bare select, so only the first 1,000 of the table's rows loaded (1,481 live).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __cfg = { rows: [] };
let __rangeCalls = [];
function mkBuilder() {
  let rangeArgs = null;
  const b = {
    select() { return b; }, order() { return b; },
    range(a, z) { rangeArgs = [a, z]; __rangeCalls.push([a, z]); return b; },
    then(resolve, reject) {
      // Like PostgREST's default cap: an un-ranged request returns at most 1,000 rows.
      const data = rangeArgs ? __cfg.rows.slice(rangeArgs[0], rangeArgs[1] + 1) : __cfg.rows.slice(0, 1000);
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => mkBuilder() }) }));

let loadFobRows;
beforeEach(async () => {
  vi.resetModules(); __rangeCalls = [];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ loadFobRows } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('loadFobRows pagination', () => {
  it('returns every row of a table larger than the 1,000-row cap, with ops_supplies mapped', async () => {
    __cfg.rows = Array.from({ length: 1481 }, (_, i) => ({ loc: String(1000 + (i % 27)), date: '2026-11-30', sales: i, ops_supplies: i }));
    const rows = await loadFobRows();
    expect(rows).toHaveLength(1481);
    expect(rows[1480].opsSupplies).toBe(1480);
    expect(__rangeCalls.length).toBeGreaterThanOrEqual(2);
  });
});
