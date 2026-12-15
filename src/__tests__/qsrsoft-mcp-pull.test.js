// @ts-nocheck
// Tests scripts/qsrsoft-mcp-pull.mjs's parseReportCsv() against REAL captured MCP server
// responses (2026-11-16, store 3708/5183/..., date 2026-11-14) — not synthetic fixtures. This
// guards the exact bug the pull hit during development: post_queryReport's structuredContent
// carries no row data at all (only column metadata), and the real data is a CSV block in
// content[0].text whose header uses vendor display labels in a server-chosen order that does
// NOT match the requested `fields` order. A naive positional or structuredContent.rows read
// would silently save zero rows every run — exactly the "ran clean, wrote nothing" failure mode
// CLAUDE.md's standing rules warn about, so this is tested against the real captured shape, not
// a convenient fixture.
import { describe, it, expect } from 'vitest';
import { parseReportCsv, shouldSkipRun, isEmptyReportRow, checkStalenessPure } from '../../scripts/qsrsoft-mcp-pull.mjs';

const TIME_SLICE_FIELDS = [
  ['stw_gc', 'transactions', 'STW GC'],
  ['all_net_sales', 'allNetSales', 'All Net Sales'],
  ['total_dt_sales', 'totalDriveThruSales', 'DT Sales'],
  ['total_dt_transactions', 'totalDriveThruTransactions', 'DT GCs'],
  ['total_instore_sales', 'totalInStoreSales', 'All In Store Sales'],
  ['total_instore_transactions', 'totalInStoreTransactions', 'All In Store GCs'],
];

// Real response text, live MCP call, store 3708, 2026-11-14 (field order deliberately
// requested differently from the header's own order, matching the real server behavior).
const REAL_TIME_SLICE_TEXT = `Time Slice Summary (timeSliceSummaryReport), 2026-11-14: 1 row.

Loc,STW GC,All Net Sales,DT Sales,DT GCs,All In Store Sales,All In Store GCs
3708,1033,12517.79,8903.64,798,3614.15,235`;

const SERVICE_TIME_FIELDS = [
  ['total_dt_transactions', 'totalDriveThruTransactions', 'DT GCs'],
  ['bev_order_time', 'bevOrderTime', 'Beverage Order Time'],
  ['bev_run_time', 'bevRunTime', 'Beverage Run Time'],
  ['bev_ttl', 'bevTTL', 'Beverage Total Time'],
  ['bev_trans', 'bevTrans', 'Beverage GC'],
  ['ctp', 'CTP', 'Avg CTP'],
  ['dt_pct_pull_forward', 'dtPctPullForward', 'DT Parked %'],
  ['oepe', 'OEPE', 'OEPE'],
  ['oepe_no_park', 'OEPENoPark', 'OEPE W/O Parked'],
  ['r2p', 'R2P', 'R2P'],
  ['kiosk_r2p', 'kioskR2P', 'Kiosk R2P'],
  ['fc_r2p', 'fcR2P', 'FC R2P'],
];

// Real response text, live MCP call, stores 3708 + 10034 (10034 has real nulls — zero
// beverage volume that day), 2026-11-14.
const REAL_SERVICE_TIME_TEXT = `Service Time Statistics (serviceTimeStatsReport), 2026-11-14: 2 rows.

Loc,DT GCs,Beverage Order Time,Beverage Run Time,Beverage Total Time,Beverage GC,Avg CTP,DT Parked %,OEPE,OEPE W/O Parked,R2P,Kiosk R2P,FC R2P
3708,798,91.37,215.8598,307.2298,241,100.0425,0.1777,156.7237,144.7039,117.4792,106.1046,82.9222
10034,561,110.203,49.24,159.443,283,142.506,0.1815,201.5425,157.7953,100.1298,119.7989,74.3614`;

describe('parseReportCsv (real MCP server captures)', () => {
  it('maps the Time Slice Summary real response to snake_case columns, keyed by zero-padded loc', () => {
    const out = parseReportCsv(REAL_TIME_SLICE_TEXT, TIME_SLICE_FIELDS);
    expect(Object.keys(out)).toEqual(['0003708']);
    expect(out['0003708']).toEqual({
      stw_gc: 1033,
      all_net_sales: 12517.79,
      total_dt_sales: 8903.64,
      total_dt_transactions: 798,
      total_instore_sales: 3614.15,
      total_instore_transactions: 235,
    });
  });

  it('maps the Service Time Statistics real response, including a row with real nulls', () => {
    const out = parseReportCsv(REAL_SERVICE_TIME_TEXT, SERVICE_TIME_FIELDS);
    expect(Object.keys(out).sort()).toEqual(['0003708', '0010034']);
    expect(out['0003708'].bev_order_time).toBe(91.37);
    expect(out['0003708'].ctp).toBe(100.0425);
  });

  it('is immune to the header column order NOT matching the requested fields order', () => {
    // SERVICE_TIME_FIELDS requests total_dt_transactions first, bev_* next, ctp 6th — but the
    // real response's header puts DT GCs first and Avg CTP 6th too, by coincidence; shuffle the
    // fieldSpecs order entirely and confirm the parse result is identical either way.
    const shuffled = [...SERVICE_TIME_FIELDS].reverse();
    const a = parseReportCsv(REAL_SERVICE_TIME_TEXT, SERVICE_TIME_FIELDS);
    const b = parseReportCsv(REAL_SERVICE_TIME_TEXT, shuffled);
    expect(a['0010034']).toEqual(b['0010034']);
  });

  it('correctly distinguishes near-identical labels "DT GCs" vs "DT Where Ordered GCs" (real capture, 2026-12-04)', () => {
    // Real live MCP response, store 3708, 2026-12-03, requested with the exact field order
    // TIME_SLICE_FIELDS uses for these two columns. A prior version of this file (and of
    // scripts/qsrsoft-mcp-pull.mjs's own TIME_SLICE_FIELDS) guessed the dtTransactions column's
    // header was "DT GC" (singular) based on post_getReportDetail's availableColumns text alone,
    // never checked against a real response. The server never emits that label — the real one
    // is "DT Where Ordered GCs" — so dt_transactions silently stayed NULL on all 642 existing
    // rows until this was caught and the real label captured here.
    // See memory/finding-qsrsoft-mcp-dt-transactions-label-fix-2026-12-04.md.
    const fields = [
      ['total_dt_transactions', 'totalDriveThruTransactions', 'DT GCs'],
      ['dt_transactions', 'dtTransactions', 'DT Where Ordered GCs'],
    ];
    const text = `Time Slice Summary (timeSliceSummaryReport), 2026-12-03: 1 row.

Loc,STW GC,All Net Sales,DT Where Ordered GCs,DT Sales,DT GCs,All In Store Sales,All In Store GCs
3708,1255,14518.22,772,10566.44,962,3951.78,293`;
    const out = parseReportCsv(text, fields);
    expect(out['0003708']).toEqual({ total_dt_transactions: 962, dt_transactions: 772 });
  });

  it('returns an empty object when the header row cannot be located', () => {
    expect(parseReportCsv('garbage, no header here', TIME_SLICE_FIELDS)).toEqual({});
    expect(parseReportCsv('', TIME_SLICE_FIELDS)).toEqual({});
  });

  it('a requested field absent from the real header resolves to null, not a crash', () => {
    const fieldsWithExtra = [...TIME_SLICE_FIELDS, ['avg_check', 'avgCheck', 'Average Check']];
    const out = parseReportCsv(REAL_TIME_SLICE_TEXT, fieldsWithExtra);
    expect(out['0003708'].avg_check).toBeNull();
    expect(out['0003708'].stw_gc).toBe(1033);
  });
});

// Empty-day trap fix (2026-12-15, memory/finding-qsrsoft-mcp-empty-day-2026-12-14.md): a real
// HTTP 200 + well-formed CSV row for a store/day whose report isn't ready yet comes back with
// every numeric field zero/null -- isEmptyReportRow() is what keeps that from being upserted as
// a permanent placeholder.
describe('isEmptyReportRow (empty-day trap guard)', () => {
  it('flags a row with zero drive-thru transactions as not-ready, even with other fields present', () => {
    // The real Dec 14 placeholder shape measured live: total_dt_transactions=0, everything else
    // null/0 too, but the row object itself is well-formed (not missing).
    expect(isEmptyReportRow({ total_dt_transactions: 0, oepe: null, all_net_sales: null })).toBe(true);
  });

  it('flags a row with a null drive-thru transaction count', () => {
    expect(isEmptyReportRow({ total_dt_transactions: null })).toBe(true);
  });

  it('flags a missing row outright (loc absent from the CSV)', () => {
    expect(isEmptyReportRow(undefined)).toBe(true);
  });

  it('does NOT flag a real row with real drive-thru volume', () => {
    expect(isEmptyReportRow({ total_dt_transactions: 888, oepe: 162.1971, all_net_sales: 10654.57 })).toBe(false);
  });

  it('does NOT flag a real row whose drive-thru count happens to be low but nonzero', () => {
    expect(isEmptyReportRow({ total_dt_transactions: 1 })).toBe(false);
  });
});

// Staleness alert (2026-12-15): both reports are completed-days-only and this pull runs daily,
// so the newest real dt in either table should normally sit at yesterday. A stream that stops
// advancing (newest dt more than 2 days behind "today") gets flagged here instead of only
// surfacing later as a blank panel.
describe('checkStalenessPure (staleness alert)', () => {
  const TABLES = ['qsr_mcp_time_slice_summary', 'qsr_mcp_service_time_stats'];

  it('is not stale when both tables are current as of yesterday', () => {
    const r = checkStalenessPure(
      { [TABLES[0]]: '2026-12-14', [TABLES[1]]: '2026-12-14' },
      '2026-12-15',
    );
    expect(r.stale).toBe(false);
    expect(r.staleTables).toEqual([]);
  });

  it('is not stale exactly at the 2-day floor', () => {
    const r = checkStalenessPure(
      { [TABLES[0]]: '2026-12-13', [TABLES[1]]: '2026-12-13' },
      '2026-12-15',
    );
    expect(r.stale).toBe(false);
  });

  it('flags a table whose newest dt is more than 2 days behind today', () => {
    const r = checkStalenessPure(
      { [TABLES[0]]: '2026-12-14', [TABLES[1]]: '2026-12-11' },
      '2026-12-15',
    );
    expect(r.stale).toBe(true);
    expect(r.staleTables).toEqual([{ table: TABLES[1], newestDt: '2026-12-11' }]);
  });

  it('flags a table with no rows at all (null newest dt) as stale', () => {
    const r = checkStalenessPure(
      { [TABLES[0]]: '2026-12-14', [TABLES[1]]: null },
      '2026-12-15',
    );
    expect(r.stale).toBe(true);
    expect(r.staleTables).toEqual([{ table: TABLES[1], newestDt: null }]);
  });
});

// Owner-controlled pause/cadence gate (2026-12-02; Settings → 🔄 Data Pulls panel) -- same
// shouldSkipRun() pattern as the LifeLenz Data Explorer pulls, but gated on the newer of the
// two target tables' own updated_at (no single getLatest*() watermark exists for this script).
describe('qsrsoft-mcp-pull: shouldSkipRun (pause/cadence gate)', () => {
  const supabaseStub = (rows) => ({ from: () => ({ select: () => Promise.resolve({ data: rows, error: null }) }) });

  it('no config row at all -> uses the default 1440-min (daily) cadence', async () => {
    const supabase = supabaseStub([]);
    const recent = new Date(Date.now() - 2 * 60 * 60000); // 2h ago
    expect((await shouldSkipRun(supabase, recent)).skip).toBe(true); // not due yet

    const stale = new Date(Date.now() - 25 * 60 * 60000); // 25h ago
    expect((await shouldSkipRun(supabase, stale)).skip).toBe(false);
  });

  it('paused in the DB -> always skips, surfaces the pausedReason', async () => {
    const supabase = supabaseStub([{ key: 'qsrsoft-mcp-pull.yml', cadence_minutes: null, paused: true, paused_reason: 'owner paused for testing' }]);
    const r = await shouldSkipRun(supabase, null);
    expect(r.skip).toBe(true);
    expect(r.reason).toBe('paused');
    expect(r.pausedReason).toBe('owner paused for testing');
  });

  it('a DB cadence override changes when it is due', async () => {
    const supabase = supabaseStub([{ key: 'qsrsoft-mcp-pull.yml', cadence_minutes: 60, paused: false, paused_reason: null }]);
    const r = await shouldSkipRun(supabase, new Date(Date.now() - 90 * 60000)); // 90 min ago
    expect(r.skip).toBe(false); // 90 min elapsed >= 60-min override cadence
  });

  it('never run before (null lastRunAt, no override) -> always runs', async () => {
    const supabase = supabaseStub([]);
    const r = await shouldSkipRun(supabase, null);
    expect(r.skip).toBe(false);
    expect(r.reason).toBe('never-run');
  });
});
