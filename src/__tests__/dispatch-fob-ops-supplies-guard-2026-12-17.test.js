// @ts-nocheck
// A FOB Excel upload must never overwrite fob_rows.ops_supplies, which the Purchase Ledger pipeline owns.
// Goes through the real saveFobRows against an in-memory fake with PostgREST upsert semantics (only the columns
// present in the payload are written on conflict), so reverting the omission in saveFobRows fails this file.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __table = new Map(); // 'loc|date' -> row
const __payloads = [];
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (t) => ({
      upsert: (rows) => {
        if (t === 'fob_rows') for (const r of rows) {
          __payloads.push(r);
          const k = r.loc + '|' + r.date;
          __table.set(k, { ...(__table.get(k) || { ops_supplies: null }), ...r });
        }
        return Promise.resolve({ error: null });
      },
    }),
  }),
}));

let saveFobRows, mapPurchaseLedgerManual;
beforeEach(async () => {
  vi.resetModules(); __table.clear(); __payloads.length = 0;
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ saveFobRows } = await import('../lib/supabase.js'));
  ({ mapPurchaseLedgerManual } = await import('../../scripts/qsrsoft-email-parse.mjs'));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const fobRow = (over = {}) => ({ loc: '5985', date: '2026-12-16', sales: 41000, baseFoodPct: 30.1, fobPct: 1.2, opsSupplies: 0, ...over });
const ledgerWrite = (loc, date, v) => {
  const p = mapPurchaseLedgerManual({ loc, date, opsSupplies: v });
  __table.set(p.loc + '|' + p.date, { ...(__table.get(p.loc + '|' + p.date) || {}), ...p });
};

describe('FOB upload never overwrites the ledger-owned ops_supplies', () => {
  it('a FOB row arriving after a ledger value leaves ops_supplies unchanged', async () => {
    ledgerWrite('5985', '2026-12-16', 3015.07);
    await saveFobRows([fobRow()]);
    const row = __table.get('5985|2026-12-16');
    expect(row.ops_supplies).toBe(3015.07);
    expect(row.sales).toBe(41000); // the FOB upload's own fields still land
    expect(row.base_food_pct).toBe(30.1);
  });
  it('the upsert payload carries no ops_supplies key, even when the parsed row has a nonzero opsSupplies', async () => {
    await saveFobRows([fobRow({ opsSupplies: 99 })]);
    expect(__payloads).toHaveLength(1);
    expect('ops_supplies' in __payloads[0]).toBe(false);
  });
  it('a FOB-first then ledger-second order still ends with the ledger value', async () => {
    await saveFobRows([fobRow()]);
    ledgerWrite('5985', '2026-12-16', 3015.07);
    expect(__table.get('5985|2026-12-16').ops_supplies).toBe(3015.07);
  });
  it('a FOB-only row (no ledger yet) has no ops_supplies value, not a fake zero', async () => {
    await saveFobRows([fobRow()]);
    expect(__table.get('5985|2026-12-16').ops_supplies).toBeNull();
  });
});
