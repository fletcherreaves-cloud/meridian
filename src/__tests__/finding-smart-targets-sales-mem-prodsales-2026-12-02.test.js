// @ts-nocheck
// Found 2026-12-02 (same investigation as finding-sales-ledger-prodsales-phantom-field):
// METRICS' 'sales' entry's mem() read `r.prodSales` off ds.salesLedgerRows -- a field that
// has never existed there (loadSalesLedger/parseSalesLedger only ever set `sales`/
// `allNetSales`). Every mapped row's `sales` came back `undefined`, so smart-targets.js's own
// fast-path gate (`mem.length && memLocs.size>=8 && memDays.size>=20`) never passed -- this
// metric silently NEVER took the "instant" in-memory path, always falling through to the heavy
// DAR-aggregate fetch. Fixed by reading `allNetSales` instead.
import { describe, it, expect } from 'vitest';
import { METRICS } from '../views/smart-targets.js';

describe("METRICS 'sales'.mem() — reads the real allNetSales field, not the phantom prodSales", () => {
  const metric = METRICS.find(m => m.key === 'sales');

  it('maps salesLedgerRows to a real numeric sales value', () => {
    const ds = { salesLedgerRows: [
      { loc: '3708', date: new Date(2026, 10, 1), allNetSales: 12829 },
      { loc: '3708', date: new Date(2026, 10, 2), allNetSales: 13500 },
    ] };
    const mapped = metric.mem(ds);
    expect(mapped).toHaveLength(2);
    expect(mapped[0].sales).toBe(12829);
    expect(mapped[1].sales).toBe(13500);
    // This is exactly what the fast-path gate in the 'sales' useEffect checks per row --
    // prove it actually passes now, not just that the field has a name.
    expect(mapped.every(r => typeof metric.daily(r) === 'number' && metric.daily(r) > 0)).toBe(true);
  });

  it('empty/missing salesLedgerRows degrades to an empty array, not a throw', () => {
    expect(metric.mem({})).toEqual([]);
    expect(metric.mem({ salesLedgerRows: [] })).toEqual([]);
  });
});
