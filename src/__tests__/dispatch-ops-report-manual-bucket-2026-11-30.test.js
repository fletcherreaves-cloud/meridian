// @ts-nocheck
// Real backlog found live 2026-11-30: 11 Operations Report uploads (source:'manual', back to
// 2026-07-02) sat in pending_reports forever, unparsed. Two independent, stacked bugs:
//
// 1. HANDLERS had no 'ops_report' entry at all -- ingest-report's detectReportType already
//    classified these correctly, but the main loop's `if (!h) continue;` silently skipped every
//    one, forever.
// 2. Even once wired, every pending_reports row with source:'manual' (not just ops_report --
//    measured live against cash-sheet/daily-glimpse/labor/sales-ledger too, 10+ files back to
//    2026-07-03) lives in a DIFFERENT storage bucket ('reports', written by uploadReportFile()
//    in src/lib/supabase.js -- the in-app Data Manager drag-drop) than the Gmail-poller/
//    local-watcher path (BUCKET='qsr-reports'). This script always downloaded from BUCKET
//    regardless of source, so every manual-source row 404'd silently (caught by the try/catch,
//    logged as a download error, never retried).
//
// See memory/finding-ops-report-two-row-header-and-manual-bucket-2026-11-30.md. Same test
// precedent as dispatch-fob-contributors-manual-upload-2026-11-30.test.js's WRITE SIDE section
// (mock @supabase/supabase-js, stub env vars, dynamic import).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let sbFromImpl = () => ({});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args) => sbFromImpl(...args), storage: { from: () => ({}) } }),
}));

const REAL_OPS_ROWS_COLUMNS = new Set(['loc', 'date', 'oepe', 'park', 'kvst', 'kvsu', 'r2p', 'updated_at']);
const REAL_CTRL_ROWS_COLUMNS = new Set([
  'loc', 'date', 'cash_os_pct', 'cash_os_amt', 't_red_a_pct', 't_red_a_cnt', 't_red_b_pct', 't_red_b_cnt',
  'pos_over_cnt', 'pos_over_amt', 'ot_hrs', 'ot_dollar', 'labor_pct', 'act_vs_need',
  'disc_pct', 'disc_amt', 'disc_cnt', 'promo_pct', 'promo_amt', 'promo_cnt',
  'cash_ref_cnt', 'cash_ref_amt', 'cashless_ref_cnt', 'cashless_ref_amt', 'manual_ref_amt',
  'drawer_opens', 'tpph', 'spph', 'avg_rate', 'emp_meal_amt', 'mgr_meal_amt',
  'act_hrs', 'crew_hrs', 'salary_mgr_hrs', 'petty_amt', 'deposit_amt', 'updated_at',
]);

describe('WRITE SIDE — qsrsoft-email-parse.mjs ops_report mapper/HANDLERS/bucket', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    sbFromImpl = () => ({});
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('HANDLERS registers ops_report against ops_rows', () => {
    expect(m.HANDLERS['ops_report']).toMatchObject({ table: 'ops_rows' });
  });

  it('mapOpsRows() builds a payload keyed only by real ops_rows columns, unpadded loc', () => {
    const parsedRow = { loc: '3708', date: new Date('2026-11-25T12:00:00Z'), oepe: 145, park: 0.1821, kvst: 54, kvsu: 0.5, r2p: 158 };
    const payload = m.mapOpsRows(parsedRow);
    for (const key of Object.keys(payload)) expect(REAL_OPS_ROWS_COLUMNS.has(key)).toBe(true);
    expect(payload.loc).toBe('3708');
    expect(payload.date).toBe('2026-11-25');
    expect(payload.oepe).toBe(145);
    expect(payload.park).toBeCloseTo(0.1821, 4);
  });

  it('mapCtrlRows() builds a payload keyed only by real ctrl_rows columns', () => {
    const parsedRow = {
      loc: '3708', date: new Date('2026-11-25T12:00:00Z'),
      cashOSPct: 0.0001, cashOSAmt: 0.81, tRedBCnt: 297, tRedBPct: 0.0614,
      tpph: 6.23, crewHrs: 188.65, actVsNeed: -10.85,
    };
    const payload = m.mapCtrlRows(parsedRow);
    for (const key of Object.keys(payload)) expect(REAL_CTRL_ROWS_COLUMNS.has(key)).toBe(true);
    expect(payload.cash_os_amt).toBeCloseTo(0.81, 2);
    expect(payload.t_red_b_cnt).toBe(297);
    expect(payload.tpph).toBeCloseTo(6.23, 2);
  });

  it('bucketFor() routes source:"manual" rows to the "reports" bucket, everything else to "qsr-reports"', () => {
    expect(m.bucketFor({ source: 'manual' })).toBe('reports');
    expect(m.bucketFor({ source: 'email' })).toBe('qsr-reports');
    expect(m.bucketFor({ source: 'local-watcher' })).toBe('qsr-reports');
    expect(m.bucketFor({})).toBe('qsr-reports');
  });
});
