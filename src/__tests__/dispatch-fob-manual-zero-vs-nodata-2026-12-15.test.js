// @ts-nocheck
// Owner report (screenshot, 2026-12-15): Targets vs Actual Monthly tab, store Durant-US Hwy
// 70/22 (loc 5985) -- Comp Waste % / Raw Waste % rendered Actual "—" while Variance showed a
// real-looking -0.20%/-0.15% and Status still read "✓ On Target" (green); Op Supply $ showed
// Actual "$0" against Target "$5,795", Variance "-$5,795" (correctly red), Status still "✓ On
// Target". Root cause, measured directly against production `fob_rows`/`qsr_fob` this session
// (not assumed): `parseFobData` (src/parsers/index.js) writes `parseFloat(cell)||0` for every
// FOB-leg field, so a blank Excel cell or a column the template dropped lands in `fob_rows` as a
// literal `0` -- indistinguishable, once stored, from a genuinely-achieved zero. Measured via
// Supabase service-role query: comp_waste/raw_waste were real (0.0006-0.0026, never exactly 0)
// for 1372-1373 of 1454 rows historically, but EXACTLY 0 for ALL 27 stores on each of the 3 most
// recent monthly uploads (2026-11-01, 2026-11-30, 2026-12-04) -- a recent upload/parse
// regression, not an organic 27-store simultaneous zero. ops_supplies was nonzero for exactly
// 1 of 1454 rows ever (the one store the owner hand-corrected, v6.139) -- a chronic gap, same
// shape. base_food_pct/condiment/disc_coupon/pl_paper_pct/pl_food_pct were nonzero on literally
// every one of the 1454 rows, including the 3 "gap" dates -- ruling out a whole-row upload
// failure and confirming this is a column-specific parse gap.
//
// `targetStatus()` itself is untouched and correct: a `null` actual already grades 'none', and a
// real `actual` of exactly `0` SHOULD grade normally (a real $0 or a real 0% can be a genuine
// win). The fix lives one layer up, in fob-reference.js's `_fobManualWindowAvg` -- it now
// recognizes, from the SAME `ds.fobRows` already in memory, when a store's zero for one of these
// three specific fields is part of a district-wide same-date pattern (>=90% of that date's rows
// also read 0/null for this one field) and excludes it from the average rather than treating it
// as a real data point. A genuinely nonzero value is NEVER excluded, whatever the rest of the
// district looks like that day, and the exclusion is scoped to the three fields measured above --
// a field with a real, if rare, legitimate zero (emp_meal/stat_var/unexplained all had a small
// number of genuine zero-rows in the same measurement) is left alone.
import { describe, it, expect } from 'vitest';
import { DEFAULT_TARGETS } from '../constants.js';
import { computeTargetsVsActual, targetStatus } from '../engine/targets-vs-actual.js';
import { resolveMetricForRange } from '../engine/fob-reference.js';

const GAP_LOC = '5985';
const REAL_LOC = '3708'; // the one store this district-wide date did NOT lose the data for
const DATE = '2026-12-04';
const RANGE = { s: new Date(2026, 11, 1), e: new Date(2026, 11, 14) }; // Dec 1-14, matches the report

// 27-store district fixture: every store's fob_rows row for DATE reads comp_waste=raw_waste=
// ops_supplies=0 EXCEPT the one real store (3708), which carries real, nonzero values --
// mirroring exactly what the live measurement found (26-27 stores flat 0, one real correction).
function _buildDs() {
  const fobRows = [];
  for (let i = 1; i <= 26; i++) {
    fobRows.push({
      loc: 'gap' + i, date: new Date(DATE + 'T00:00:00'), sales: 50000 + i,
      baseFoodPct: 0.27, condiment: 0.019, discCoupon: 0.013, pLPaperPct: 0.035, pLFoodPct: 0.28,
      compWaste: 0, rawWaste: 0, opsSupplies: 0,
    });
  }
  fobRows.push({
    loc: REAL_LOC, date: new Date(DATE + 'T00:00:00'), sales: 41921.05,
    baseFoodPct: 0.27, condiment: 0.019, discCoupon: 0.013, pLPaperPct: 0.035, pLFoodPct: 0.28,
    compWaste: 0.0018, rawWaste: 0.0022, opsSupplies: 1882.62,
  });
  // Op Supply is a cumulative Purchase Ledger figure stamped with its period END (2026-12-17 audit): the real store's ledger row for
  // this Dec 1-14 report is the 12-15 snapshot, not the 12-04 FOB upload row.
  fobRows.push({ loc: REAL_LOC, date: new Date('2026-12-15T00:00:00'), opsSupplies: 1882.62 });
  // The store under test (5985) itself only has the gap-shaped row for this window -- the exact
  // shape the owner's screenshot showed (one manual row in-window, comp/raw/ops all 0).
  fobRows.push({
    loc: GAP_LOC, date: new Date(DATE + 'T00:00:00'), sales: 79847.52,
    baseFoodPct: 0.289, condiment: 0.02, discCoupon: 0.015, pLPaperPct: 0.0365, pLFoodPct: 0.289,
    compWaste: 0, rawWaste: 0, opsSupplies: 0,
  });
  // Auto sources (qsr_fob / qsr_ebos_daily) are empty/unusable for this window -- matches the
  // live measurement (qsr_fob's prod_sales_amt null since 2026-11-29; qsr_ebos_daily frozen at
  // 2026-11-17) -- so every one of these metrics' AUTO leg resolves null and the report falls
  // through to the manual tier under test.
  return { fobRows, qsrFobRows: [], ebosRows: [], allMonthlyTargets: {} };
}

describe('fob-reference.js — manual-upload zero vs. no-data (2026-12-15 district-wide gap)', () => {
  it('resolveMetricForRange returns null (not 0) for compWastePct/rawWastePct when the district-wide pattern flags the date', () => {
    const ds = _buildDs();
    expect(resolveMetricForRange(ds, GAP_LOC, 'compWastePct', RANGE)).toBeNull();
    expect(resolveMetricForRange(ds, GAP_LOC, 'rawWastePct', RANGE)).toBeNull();
  });

  it('resolveMetricForRange returns null (not 0) for opSupplyTarget under the same pattern', () => {
    const ds = _buildDs();
    expect(resolveMetricForRange(ds, GAP_LOC, 'opSupplyTarget', RANGE)).toBeNull();
  });

  it('a genuinely nonzero manual value is NEVER suppressed, whatever the rest of the district looks like that date', () => {
    const ds = _buildDs();
    expect(resolveMetricForRange(ds, REAL_LOC, 'compWastePct', RANGE)).toBeCloseTo(0.0018, 6);
    expect(resolveMetricForRange(ds, REAL_LOC, 'rawWastePct', RANGE)).toBeCloseTo(0.0022, 6);
    expect(resolveMetricForRange(ds, REAL_LOC, 'opSupplyTarget', RANGE)).toBeCloseTo(1882.62, 2);
  });

  it('computeTargetsVsActual (the real report entry point) grades the gap store "none", never "ok", for the affected rows', () => {
    const ds = _buildDs();
    const [row] = computeTargetsVsActual(ds, [GAP_LOC], {
      which: 'monthly', range: RANGE, allMonthlyTargets: {}, targetMonthYm: '2026-12',
    });
    const byKey = Object.fromEntries(row.metrics.map(m => [m.key, m]));
    for (const key of ['compWastePct', 'rawWastePct', 'opSupplyTarget']) {
      expect(byKey[key].actual, `${key}.actual`).toBeNull();
      expect(byKey[key].status, `${key}.status`).toBe('none');
      // Before this fix, actual read 0 and status read 'ok' (a real target beats a $0/0% actual
      // on a lower-is-better metric) -- the regression this test guards against reverting to.
      expect(byKey[key].status).not.toBe('ok');
    }
  });

  it('computeTargetsVsActual still grades a genuinely reported result normally for the one real store', () => {
    const ds = _buildDs();
    const [row] = computeTargetsVsActual(ds, [REAL_LOC], {
      which: 'monthly', range: RANGE, allMonthlyTargets: {}, targetMonthYm: '2026-12',
    });
    const byKey = Object.fromEntries(row.metrics.map(m => [m.key, m]));
    expect(byKey.compWastePct.actual).toBeCloseTo(0.0018, 6);
    expect(byKey.compWastePct.status).not.toBe('none');
    expect(byKey.opSupplyTarget.actual).toBeCloseTo(1882.62, 2);
    expect(byKey.opSupplyTarget.status).not.toBe('none');
  });

  it('the exclusion is scoped to the three measured fields -- a field with a real, legitimate zero elsewhere is untouched', () => {
    // unexDiffPct (fobLeg 'unexplained') genuinely reads 0 for some real stores/months in
    // production (105/1454 measured) -- a district-wide-zero date must not blanket-null it the
    // way compWaste/rawWaste/opsSupplies are, or a real "fully explained" result would be
    // misreported as "no data".
    const ds = _buildDs();
    ds.fobRows = ds.fobRows.map(r => ({ ...r, unexplained: 0 })); // every row, including GAP_LOC, reports a real 0
    const value = resolveMetricForRange(ds, GAP_LOC, 'unexDiffPct', RANGE);
    expect(value).toBe(0); // NOT null -- a real, legitimate zero stays a real zero
  });

  it('targetStatus itself is unchanged: a null actual still grades none, a real actual (incl. a real 0) still grades on its own merits', () => {
    expect(targetStatus(0.002, null, 'lower')).toBe('none');
    expect(targetStatus(0.002, 0, 'lower')).toBe('ok'); // a real $0/0% genuinely beats a lower-is-better target
    expect(targetStatus(5795, 0, 'lower')).toBe('ok');
  });
});

describe('fob-reference.js — manual-upload zero vs. no-data: sample-size guard', () => {
  it('does not flag a thin sample (fewer than 5 same-date rows) as a district-wide gap', () => {
    const ds = {
      fobRows: [
        { loc: GAP_LOC, date: new Date(DATE + 'T00:00:00'), sales: 79847.52, compWaste: 0, rawWaste: 0 },
        { loc: 'x1', date: new Date(DATE + 'T00:00:00'), compWaste: 0 },
        { loc: 'x2', date: new Date(DATE + 'T00:00:00'), compWaste: 0 },
      ],
      qsrFobRows: [], ebosRows: [],
    };
    // Only 3 same-date rows total -- below the 5-row minimum sample, so the store's own 0 is
    // reported as a real (if suspicious-looking) value, not silently nulled on a thin sample.
    expect(resolveMetricForRange(ds, GAP_LOC, 'compWastePct', RANGE)).toBe(0);
  });
});
