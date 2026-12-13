// @ts-nocheck
// Owner report (2026-12-13, screenshot): AAG Controls & Integrity showed "T-Red After Count: 0"
// (a real, confident number) right next to "T-Red After %: —" for the same store/period. Root
// cause: src/lib/supabase.js's loadOpsCashSheet row-mapper derived tRedAPct/tRedBPct only when
// the raw `treds_after_amt`/`treds_before_amt` $ columns were non-null, while tRedACnt/tRedBCnt
// came from the INDEPENDENT `treds_after_qty`/`treds_before_qty` columns -- a day with a
// confirmed 0 count can still have a null $ column (upstream report simply never wrote it for a
// zero-incident day), so the percentage read "—" instead of the "0.00%" the count leg already
// proved was correct. Fixed by treating a confirmed `qty===0` as implying `amt=0` too (zero
// incidents can never produce a nonzero dollar total), for both the After and Before legs.
import { describe, it, expect } from 'vitest';
import { mapOpsCashSheetRow } from '../lib/supabase.js';

const baseRow = (overrides = {}) => ({
  loc: '0003708', dt: '2026-12-11', net_sales_amt: 10000,
  treds_after_amt: null, treds_after_qty: null,
  treds_before_amt: null, treds_before_qty: null,
  ...overrides,
});

describe('mapOpsCashSheetRow — T-Red %/count null-vs-confirmed-zero (2026-12-13)', () => {
  it('a confirmed 0 count with a null $ column now reads 0%, not "—" (the exact reported bug)', () => {
    const row = mapOpsCashSheetRow(baseRow({ treds_after_qty: 0, treds_after_amt: null }));
    expect(row.tRedACnt).toBe(0);
    expect(row.tRedAAmt).toBe(0); // was null before the fix
    expect(row.tRedAPct).toBe(0); // was null before the fix -- this is the reported "—"
  });

  it('same fix applies symmetrically to the Before leg', () => {
    const row = mapOpsCashSheetRow(baseRow({ treds_before_qty: 0, treds_before_amt: null }));
    expect(row.tRedBCnt).toBe(0);
    expect(row.tRedBAmt).toBe(0);
    expect(row.tRedBPct).toBe(0);
  });

  it('a real nonzero $ amount is used as-is, never overridden by the count coercion', () => {
    const row = mapOpsCashSheetRow(baseRow({ treds_after_qty: 3, treds_after_amt: 45.67 }));
    expect(row.tRedAAmt).toBe(45.67);
    expect(row.tRedAPct).toBeCloseTo(45.67 / 10000, 10);
  });

  it('a genuinely UNKNOWN count (qty null, not 0) still reads "no data" (null), not a false 0%', () => {
    const row = mapOpsCashSheetRow(baseRow({ treds_after_qty: null, treds_after_amt: null }));
    expect(row.tRedACnt).toBeNull();
    expect(row.tRedAAmt).toBeNull();
    expect(row.tRedAPct).toBeNull(); // genuinely missing, correctly stays "—"
  });

  it('net_sales_amt<=0 still yields a null pct even with a confirmed 0 count (no valid denominator)', () => {
    const row = mapOpsCashSheetRow(baseRow({ net_sales_amt: 0, treds_after_qty: 0 }));
    expect(row.tRedAPct).toBeNull();
  });
});
