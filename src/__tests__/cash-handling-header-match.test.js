// @ts-nocheck
// Dispatch #172 — glimpseRows.cashOS vs qsr_cash_sheet.cash_over_or_short reconciled at
// only 1/135 (0.7%) sampled store-days in dispatch #165's audit, and cashRows.cashRefAmt
// at 44/135. Live measurement (SUPABASE_SERVICE_ROLE_KEY, 2026-08-27) found both were
// mechanical header-name bugs, not a real data discrepancy: parseDailyGlimpse's cashOS/
// cashOSPct candidates never matched the real Daily Glimpse column ("Over/Short $"/"Over/
// Short %", confirmed from a real ingested daily_glimpse_daily_*.csv), and parseCashSheet's
// cash/cashless-refund + POS-over-count candidates used singular "Refund"/"Count" while the
// real Cash Sheet Extract report uses plural "Refunds"/"Qty" (confirmed from a real ingested
// cash_sheet_extract_daily_*.csv) — so both fields silently defaulted to 0 on every row ever
// parsed (measured: 0 of 1,431 live daily_glimpse_daily rows had a nonzero cash_os; 0 of 135
// sampled cash_sheet_daily rows had a nonzero cash_ref_amt). Full writeup:
// memory/finding-cash-handling-discrepancy-2026-08-27.md
//
// These fixtures reproduce the REAL header text observed live, so a future header-name
// regression here is caught by a parse producing 0 (or an unmatched -1 column index) again,
// not by trusting the candidate list is right.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseDailyGlimpse, parseCashSheet, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromAOA(aoa, sheetName) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return wb;
}

describe('parseDailyGlimpse — Over/Short header (dispatch #172)', () => {
  // Trimmed real header row from a live daily_glimpse_daily_2026-08-19.csv (2-row header;
  // row 0 = section labels, row 1 = column names — autoHdrRow finds row 1 via 'Loc').
  const HEADER = [
    'Loc', 'All Net Sales', 'STW GC', 'DT Sales', 'DT GC', 'Punch Labor %',
    'Promo Amt', 'Promo Pct', 'Over/Short $', 'Over/Short %',
    'POS Overrings Cnt', 'POS Overrings Amt', 'Cash Refund Cnt', 'Cash Refund Amt',
  ];
  const ROW = [3708, '$10,394.52', 1040, '$7,463.14', 799, '23.01%', '$434.01', '4.18%',
    '-$2,889.99', '-27.80%', 10, '$65.98', 2, '$5.44'];
  const aoa = [['section'], HEADER, ROW];
  const rows = parseDailyGlimpse(wbFromAOA(aoa, 'Glimpse'), new Date('2026-08-19T12:00:00Z'));

  it('parses one store row', () => { expect(rows.length).toBe(1); });

  it('cashOS reads the real "Over/Short $" column, not 0', () => {
    expect(rows[0].cashOS).toBeCloseTo(-2889.99, 2);
  });

  it('cashOSPct reads the real "Over/Short %" column, not 0', () => {
    expect(rows[0].cashOSPct).toBeCloseTo(-0.278, 3);
  });

  it('sibling fields (promoAmt, posOverAmt) that already matched keep working', () => {
    expect(rows[0].promoAmt).toBeCloseTo(434.01, 2);
    expect(rows[0].posOverAmt).toBeCloseTo(65.98, 2);
  });
});

// Mass-review notes 70 (2026-10-13) — "DT Parked %"/"KVS Healthy %" un-populated across the
// Scoreboard/Shift Analysis/Leaderboards/One-Pager. Live-measured (service-role Supabase query)
// that daily_glimpse_daily's parked_pct and kvs_healthy are 0 for literally every row ever
// ingested (783/783 in a 30-day sample, all-time max also 0), while sibling oepe/cashOSPct on
// the SAME rows carry real nonzero spreads — i.e. this specific header never matches any fc()
// candidate on the real report (same failure class as dispatch #172's cashOS bug just above),
// and the resulting parsePct(undefined)->0/parseNum(undefined)->0 default poisons metric-
// source.js's mode:'any' park/kvsHealthy chains, which accept a literal 0 as a real answer and
// so never fall through to opsServiceRows' real, auto-pulled, nonzero qsr_service_stats data
// (also live-confirmed: dt_cars_held/healthy_cnt/unhealthy_cnt are real and nonzero in the same
// window). Fixed by having parseDailyGlimpse emit null (not 0) when the column itself is absent
// (C.x === -1), while still parsing a real but blank cell as a genuine 0 when the column exists.
describe('parseDailyGlimpse — parkedPct/kvst/kvsItems/kvsHealthy null when column absent (mass-review notes 70, 2026-10-13)', () => {
  // This header carries NONE of parkedPct/kvst/kvsItems/kvsHealthy — reproduces the live,
  // measured shape (every one of these four columns absent from the real report for this tenant).
  const HEADER = ['Loc', 'All Net Sales', 'STW GC', 'DT Sales', 'DT GC', 'Punch Labor %',
    'Over/Short $', 'Over/Short %', 'OEPE W/O Parked'];
  const ROW = [3708, '$10,394.52', 1040, '$7,463.14', 799, '23.01%', '-$2,889.99', '-27.80%', 110];
  const aoa = [['section'], HEADER, ROW];
  const rows = parseDailyGlimpse(wbFromAOA(aoa, 'Glimpse'), new Date('2026-10-11T12:00:00Z'));

  it('parkedPct is null, not 0, when "Parked %"/"DT Parked %" is absent from the header', () => {
    expect(rows[0].parkedPct).toBeNull();
  });
  it('kvst is null, not 0, when the KVS Time column is absent', () => {
    expect(rows[0].kvst).toBeNull();
  });
  it('kvsItems is null, not 0, when the KVS Items column is absent', () => {
    expect(rows[0].kvsItems).toBeNull();
  });
  it('kvsHealthy is null, not 0, when the KVS Healthy Usage column is absent', () => {
    expect(rows[0].kvsHealthy).toBeNull();
  });
  it('a present, matched field (oepe) is unaffected by the guard', () => {
    expect(rows[0].oepe).toBeCloseTo(110, 2);
  });

  const HEADER2 = [...HEADER, 'Parked %', 'KVS Healthy Usage'];
  const ROW2 = [...ROW, '12.50%', '88.00%'];
  const rows2 = parseDailyGlimpse(wbFromAOA([['section'], HEADER2, ROW2], 'Glimpse'), new Date('2026-10-11T12:00:00Z'));
  it('a present column still parses its real value (guard does not break the matching case)', () => {
    expect(rows2[0].parkedPct).toBeCloseTo(0.125, 3);
    expect(rows2[0].kvsHealthy).toBeCloseTo(0.88, 3);
  });

  const HEADER3 = [...HEADER, 'Parked %'];
  const ROW3 = [...ROW, ''];
  const rows3 = parseDailyGlimpse(wbFromAOA([['section'], HEADER3, ROW3], 'Glimpse'), new Date('2026-10-11T12:00:00Z'));
  it('a present column with a genuinely blank cell still parses as a real 0, not null', () => {
    expect(rows3[0].parkedPct).toBe(0);
  });
});

describe('parseCashSheet — plural Refunds/Qty headers (dispatch #172)', () => {
  // Trimmed real header row from a live cash_sheet_extract_daily_2026-08-19.csv.
  const HEADER = [
    'Loc', 'Net Sales', 'Average Check', 'STW GC',
    'Cash Over/Short', 'POS Overring Amt', 'POS Overring Qty',
    'Cash Refunds Qty', 'Cash Refunds Amt', 'Cashless Refunds Qty', 'Cashless Refunds Amt',
  ];
  const ROW = ['3708', '$9,852.18', '$9.47', 1040,
    '-$15.98', '$44.10', 7,
    2, '$22.57', 1, '$14.18'];
  const aoa = [HEADER, ROW];
  const rows = parseCashSheet(wbFromAOA(aoa, 'Cash Sheet'), 'cash_sheet_extract_daily_2026-08-19.csv');

  it('parses one store row', () => { expect(rows.length).toBe(1); });

  it('cashOS reads "Cash Over/Short" (this header always matched — not the bug)', () => {
    expect(rows[0].cashOS).toBeCloseTo(-15.98, 2);
  });

  it('cashRefAmt reads the real plural "Cash Refunds Amt", not 0', () => {
    expect(rows[0].cashRefAmt).toBeCloseTo(22.57, 2);
  });

  it('cashRefCnt reads the real "Cash Refunds Qty", not 0', () => {
    expect(rows[0].cashRefCnt).toBe(2);
  });

  it('cashlessRefAmt reads the real plural "Cashless Refunds Amt", not 0', () => {
    expect(rows[0].cashlessRefAmt).toBeCloseTo(14.18, 2);
  });

  it('cashlessRefCnt reads the real "Cashless Refunds Qty", not 0', () => {
    expect(rows[0].cashlessRefCnt).toBe(1);
  });

  it('posOverCnt reads the real "POS Overring Qty", not 0', () => {
    expect(rows[0].posOverCnt).toBe(7);
  });

  it('posOverAmt (already-matching header) keeps working', () => {
    expect(rows[0].posOverAmt).toBeCloseTo(44.10, 2);
  });
});

// 2026-12-15 — cash_os_pct derivation (memory/finding-cash-sheet-os-pct-never-derived-
// 2026-12-15.md). The real Cash Sheet Extract report has NO percentage column at all for Cash
// Over/Short — confirmed from a real ingested cash_sheet_extract_daily_2026-12-13.csv (134
// columns, only "Cash Over/Short", nothing "%"-suffixed for it). parsePct(undefined) used to
// silently return 0 for every one of 4,563 rows ever written to cash_sheet_daily, including
// days with a real four-figure cash short (store 5985, 2026-12-13: -$4,030.37 on $21,085.35 net
// sales). Fixed by deriving cashOSPct from cashOS/allNetSales when no %-column is present.
describe('parseCashSheet — cashOSPct derived from cashOS/allNetSales when no real %-column exists (2026-12-15)', () => {
  const HEADER = ['Loc', 'Net Sales', 'Average Check', 'STW GC', 'Cash Over/Short'];

  it('derives a real, large negative % for a genuine cash short — the store-5985 shape', () => {
    // Trimmed real figures, store 5985, 2026-12-13: Net Sales $21,085.35, Cash Over/Short -$4,030.37.
    const ROW = ['5985', '$21,085.35', '$12.33', 1710, '-$4,030.37'];
    const rows = parseCashSheet(wbFromAOA([HEADER, ROW], 'Cash Sheet'), 'cash_sheet_extract_daily_2026-12-13.csv');
    expect(rows[0].cashOS).toBeCloseTo(-4030.37, 2);
    expect(rows[0].cashOSPct).toBeCloseTo(-4030.37 / 21085.35, 4); // ≈ -0.1911, i.e. -19.11%
  });

  it('derives 0 (not a false 0 masking a real miss) when cash is genuinely balanced', () => {
    const ROW = ['3708', '$10,654.57', '$9.62', 1107, '$0.00'];
    const rows = parseCashSheet(wbFromAOA([HEADER, ROW], 'Cash Sheet'), 'cash_sheet_extract_daily_2026-12-14.csv');
    expect(rows[0].cashOSPct).toBe(0);
  });

  it('derives null (not 0) when net sales is zero/absent, avoiding a divide-by-zero false reading', () => {
    const ROW = ['3708', '$0.00', '$0.00', 0, '-$15.00'];
    const rows = parseCashSheet(wbFromAOA([HEADER, ROW], 'Cash Sheet'), 'cash_sheet_extract_daily_2026-12-14.csv');
    expect(rows[0].cashOSPct).toBeNull();
  });

  it('still prefers a real %-column when QSRSoft ever adds one, over deriving', () => {
    const headerWithPct = [...HEADER, 'Cash Over/Short %'];
    const ROW = ['5985', '$21,085.35', '$12.33', 1710, '-$4,030.37', '-5.00%'];
    const rows = parseCashSheet(wbFromAOA([headerWithPct, ROW], 'Cash Sheet'), 'cash_sheet_extract_daily_2026-12-13.csv');
    expect(rows[0].cashOSPct).toBeCloseTo(-0.05, 4); // the real column wins, not the derived ≈-0.191
  });
});
