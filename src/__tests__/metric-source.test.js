import { describe, it, expect } from 'vitest';
import { metricDaily, metricSeries, metricAvg, cashOSPctMaskedZero } from '../engine/metric-source.js';

const d = s => new Date(s + 'T00:00:00');
const range = { s: d('2026-06-01'), e: d('2026-06-30') };

describe('metric-source resolver (auto-first)', () => {
  it('metricDaily prefers auto Glimpse over the manual Ops upload, and manual fills gaps', () => {
    // Corrected 2026-08-08: this asserted manual-wins, contradicting the auto-first rule.
    const ds = {
      opsRows: [
        { loc: '1', date: d('2026-06-01'), oepe: 150 },                 // manual — must NOT win
        { loc: '1', date: d('2026-06-04'), oepe: 143 },                 // manual FILLS a day glimpse lacks
      ],
      glimpseRows: [
        { loc: '1', date: d('2026-06-01'), oepe: 999 },                 // auto wins day 1
        { loc: '1', date: d('2026-06-02'), oepe: 165 },                 // glimpse-only day
      ],
    };
    expect(metricDaily(ds, '1', d('2026-06-01'), 'oepe')).toBe(999);
    expect(metricDaily(ds, '1', d('2026-06-04'), 'oepe')).toBe(143);   // last-resort fill still works
    expect(metricDaily(ds, '1', d('2026-06-02'), 'oepe')).toBe(165);
    expect(metricDaily(ds, '1', d('2026-06-03'), 'oepe')).toBeNull();
  });

  it('labor% resolves ctrl → glimpse → labor (settled-first ctrlRows owner-approved 2026-12-15; Glimpse still beats manual laborRows)', () => {
    // Notes 35: labor% is PUNCHED for all locs; the auto Daily-Glimpse punched % is ordered
    // ahead of the manual Labor rows so a stale manual value can't override the cloud-fresh one.
    const ds = { glimpseRows: [{ loc: '7', date: d('2026-06-05'), laborPct: 0.24 }] };
    expect(metricDaily(ds, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.24, 5);
    // Glimpse (auto) beats laborRows (manual) for the same day:
    const ds2 = {
      laborRows:   [{ loc: '7', date: d('2026-06-05'), laborPct: 0.31 }],  // manual — should NOT win
      glimpseRows: [{ loc: '7', date: d('2026-06-05'), laborPct: 0.24 }],  // auto punched — wins
    };
    expect(metricDaily(ds2, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.24, 5);
    // Controls (the Operations Report's own Punched Labor %) now LEADS Glimpse (owner-approved
    // settled-first exception, 2026-12-15: ctrl_rows 0.002 pt mean abs diff to the report over 1,171
    // store-days vs Glimpse 0.08 pt). Before this, Glimpse led because a manual Controls upload from
    // before the 2026-08-03 parser fix could hold a non-punched value; Nov-Dec rows measured clean.
    const ds3 = { ctrlRows: [{ loc: '7', date: d('2026-06-05'), laborPct: 0.22 }],
                  glimpseRows: [{ loc: '7', date: d('2026-06-05'), laborPct: 0.24 }] };
    expect(metricDaily(ds3, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.22, 5);
    // Glimpse still fills a day Controls doesn't cover:
    const ds4 = { ctrlRows: [{ loc: '7', date: d('2026-06-06'), laborPct: 0.22 }],
                  glimpseRows: [{ loc: '7', date: d('2026-06-05'), laborPct: 0.24 }] };
    expect(metricDaily(ds4, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.24, 5);
    // ...and Controls fills a day Glimpse doesn't:
    expect(metricDaily(ds4, '7', d('2026-06-06'), 'laborPct')).toBeCloseTo(0.22, 5);
  });

  // 2026-11-09 Shift Scoreboard finding: qsr_labor_summary's crew_labor_hours leg lags real
  // punches on an in-progress day — measured live sitting at the same tiny value across >10
  // successive 15-min pulls while the DAR's actual_punched_hours kept climbing. Undetected, the
  // laborPct derive (laborDollar ÷ sales) divides a full day's sales by that sliver of labor $,
  // producing a Labor % an order of magnitude too low.
  describe("laborPct derive — in-progress-day staleness guard", () => {
    const dsDerive = (laborDollar, sales, actHrs, crewHrs) => ({
      qsrActSummaryRows: [{ loc: '7', date: d('2026-06-05'), sales, actHrs }],
      opsLaborRows: [{ loc: '7', date: d('2026-06-05'), laborDollar, crewHrs }],
    });

    it('returns null when crewHrsReported covers less than half of actHrs (the measured bug shape)', () => {
      // Durant, 2026-11-09: crew_labor_hours 2.92 vs DAR actHrs 163.57, laborDollar 41 / sales
      // 10731.54 would otherwise read 0.0038 (0.38%) against a ~19.5% target.
      const ds = dsDerive(41, 10731.54, 163.57, 2.92);
      expect(metricDaily(ds, '7', d('2026-06-05'), 'laborPct')).toBeNull();
    });

    it('resolves the real ratio when crewHrsReported tracks actHrs normally', () => {
      const ds = dsDerive(2000, 10000, 160, 155);
      expect(metricDaily(ds, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.2, 5);
    });

    it('does not fire on a genuinely early, low-volume day where both legs are small', () => {
      const ds = dsDerive(20, 300, 1.5, 1.4);
      expect(metricDaily(ds, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(20 / 300, 5);
    });

    it('never fires when crewHrsReported is simply absent (unknown, not stale)', () => {
      const ds = {
        qsrActSummaryRows: [{ loc: '7', date: d('2026-06-05'), sales: 10000, actHrs: 160 }],
        opsLaborRows: [{ loc: '7', date: d('2026-06-05'), laborDollar: 2000 }],
      };
      expect(metricDaily(ds, '7', d('2026-06-05'), 'laborPct')).toBeCloseTo(0.2, 5);
    });
  });

  it("'any' mode keeps 0 / negative values (cash O/S)", () => {
    const ds = { ctrlRows: [{ loc: '1', date: d('2026-06-01'), cashOSPct: 0 }, { loc: '1', date: d('2026-06-02'), cashOSPct: -0.03 }] };
    expect(metricDaily(ds, '1', d('2026-06-01'), 'cashOSPct')).toBe(0);
    expect(metricDaily(ds, '1', d('2026-06-02'), 'cashOSPct')).toBe(-0.03);
  });

  it("'pos' mode ignores 0 and looks to the next source", () => {
    const ds = {
      opsRows: [{ loc: '1', date: d('2026-06-01'), oepe: 0 }],          // 0 = no real data
      glimpseRows: [{ loc: '1', date: d('2026-06-01'), oepe: 170 }],
    };
    expect(metricDaily(ds, '1', d('2026-06-01'), 'oepe')).toBe(170);
  });

  // #150/#178 item 6: kvsHealthy and park used to be mode:'pos', so a genuine 0% (never used
  // the 2nd-side KVS window / never parked a car) was discarded as "no data" and fell through
  // to a worse/stale source — a real bad value silently dropped rather than graded.
  it("kvsHealthy is mode:'any' — a genuine 0% is kept, not treated as missing", () => {
    const ds = { glimpseRows: [{ loc: '1', date: d('2026-06-01'), kvsHealthy: 0 }] };
    expect(metricDaily(ds, '1', d('2026-06-01'), 'kvsHealthy')).toBe(0);
  });

  it("park is mode:'any' — a genuine 0% is kept, not treated as missing", () => {
    const ds = { glimpseRows: [{ loc: '1', date: d('2026-06-01'), parkedPct: 0 }] };
    expect(metricDaily(ds, '1', d('2026-06-01'), 'park')).toBe(0);
  });

  it('metricSeries + metricAvg mean the freshest daily value per day', () => {
    const ds = {
      opsRows: [{ loc: '1', date: d('2026-06-01'), oepe: 150 }],
      glimpseRows: [{ loc: '1', date: d('2026-06-02'), oepe: 170 }],
    };
    const s = metricSeries(ds, '1', range, 'oepe');
    expect(Object.keys(s).length).toBe(2);
    expect(metricAvg(ds, ['1'], range, 'oepe')).toBe(160);   // (150+170)/2
  });

  it('metricAvg spans multiple locs, null when no data', () => {
    const ds = { ctrlRows: [
      { loc: '1', date: d('2026-06-01'), laborPct: 0.22 },
      { loc: '2', date: d('2026-06-01'), laborPct: 0.24 },
    ] };
    expect(metricAvg(ds, ['1', '2'], range, 'laborPct')).toBeCloseTo(0.23, 5);
    expect(metricAvg(ds, ['3'], range, 'laborPct')).toBeNull();
  });

  it('accepts STRING ranges against Date-typed rows (One-Pager bug regression)', () => {
    // Cloud rows carry Date objects (via _mkDate); the One-Pager passes "YYYY-MM-DD"
    // string ranges. A raw Date >= string coerces to NaN and dropped every row.
    const ds = { glimpseRows: [
      { loc: '1', date: d('2026-06-10'), laborPct: 0.25, oepe: 160 },
      { loc: '1', date: d('2026-06-20'), laborPct: 0.23, oepe: 150 },
    ] };
    const strRange = { s: '2026-06-01', e: '2026-06-30' };
    expect(Object.keys(metricSeries(ds, '1', strRange, 'laborPct')).length).toBe(2);
    expect(metricAvg(ds, ['1'], strRange, 'laborPct')).toBeCloseTo(0.24, 5);
    expect(metricAvg(ds, ['1'], strRange, 'oepe')).toBe(155);
    // string range must also EXCLUDE out-of-window rows
    expect(metricAvg(ds, ['1'], { s: '2026-07-01', e: '2026-07-31' }, 'oepe')).toBeNull();
  });

  it('derives cloud TPPH from the DAR summary source', () => {
    const ds = { qsrActSummaryRows: [{ loc: '1', date: d('2026-06-05'), tpph: 5.4 }] };
    expect(metricDaily(ds, '1', d('2026-06-05'), 'tpph')).toBe(5.4);
    // manual Controls TPPH still wins first
    const ds2 = { ctrlRows: [{ loc: '1', date: d('2026-06-05'), tpph: 6.0 }],
                  qsrActSummaryRows: [{ loc: '1', date: d('2026-06-05'), tpph: 5.4 }] };
    expect(metricDaily(ds2, '1', d('2026-06-05'), 'tpph')).toBeCloseTo(5.4, 4); // auto DAR wins over manual ctrl
  });
});

// 2026-12-15, memory/finding-cash-sheet-os-pct-never-derived-2026-12-15.md's follow-up gate:
// cashOSPctMaskedZero re-checks the exact masking signature that bug produced (a stored 0%
// next to a real nonzero dollar figure) LIVE, not just at fix time, so a still-un-backfilled
// row or a future regression can be told apart from a genuine $0 day.
describe('cashOSPctMaskedZero (live cash-integrity verification, 2026-12-15)', () => {
  it('flags a day whose stored cashOSPct is 0 while the same day carries a real nonzero cashOS dollar figure', () => {
    // The exact pre-backfill cash_sheet_daily shape: cash_os_pct never derived (literal 0),
    // cash_os (the dollar figure) real and large. cashRows carries BOTH fields on the same row.
    const ds = { cashRows: [{ loc: '5985', date: d('2026-12-13'), cashOSPct: 0, cashOS: -4030.37 }] };
    expect(cashOSPctMaskedZero(ds, '5985', { s: d('2026-12-01'), e: d('2026-12-13') })).toBe(true);
  });

  it('does NOT flag a genuine $0/0% day (balanced cash, not a masked miss)', () => {
    const ds = { cashRows: [{ loc: '5985', date: d('2026-12-13'), cashOSPct: 0, cashOS: 0 }] };
    expect(cashOSPctMaskedZero(ds, '5985', { s: d('2026-12-01'), e: d('2026-12-13') })).toBe(false);
  });

  it('does NOT flag once the row has been backfilled with the real derived percentage', () => {
    const ds = { cashRows: [{ loc: '5985', date: d('2026-12-13'), cashOSPct: -0.1911, cashOS: -4030.37 }] };
    expect(cashOSPctMaskedZero(ds, '5985', { s: d('2026-12-01'), e: d('2026-12-13') })).toBe(false);
  });

  it('does NOT flag a day resolved via the derive() fallback itself (it already guards div-by-zero to null, never a false 0)', () => {
    // No cashRows/glimpseRows/ctrlRows row at all for this day — only the raw $ legs exist, so
    // cashOSPct can only be answered by METRIC_SOURCES.cashOSPct's own derive(cashOSAmt, netSalesAmt).
    // A genuine $0-over-$0-sales derived day legitimately resolves to a real 0, source:'derived'.
    const ds = { opsCashRows: [{ loc: '5985', date: d('2026-12-13'), cashOSAmt: 0, netSalesAmt: 20000 }] };
    expect(cashOSPctMaskedZero(ds, '5985', { s: d('2026-12-01'), e: d('2026-12-13') })).toBe(false);
  });

  it('with no data at all for the window, returns false (nothing to flag)', () => {
    expect(cashOSPctMaskedZero({}, '5985', { s: d('2026-12-01'), e: d('2026-12-13') })).toBe(false);
  });
});
