// @ts-nocheck
// Caught live (2026-11-29) running scripts/qsrsoft-email-parse.mjs for real against production
// Supabase (unrelated testing, PR #2066's on-hand/variance smoke test):
//   ✗ upsert labor_exceptions_detail_daily batch 0: invalid input syntax for type numeric: "12:02"
//
// Root cause: supabase/schema-labor-analysis-exceptions-email.sql's labor_exceptions_detail_daily
// table declares act_start/act_end/sch_start/sch_end/shift_length as `numeric`, with its own
// comment spelling out the intent -- "Excel time-of-day fraction (×24 for hours) -- intentionally
// raw; format at the display layer, same raw-passthrough convention parseRaw-based parsers use
// elsewhere." mapLaborExceptionsDetail() (scripts/qsrsoft-email-parse.mjs) formatted that raw
// fraction into an "HH:MM" string (via a now-removed xlTimeToHHMM helper) before writing it --
// sending a string into a numeric column, which Postgres rejects. upsertRows() logs and continues
// past a failed batch rather than throwing, so this has been silently dropping every detail row
// since the table shipped (v5.804, 2026-11-16) with zero visibility until this live run.
//
// Fixed by passing the raw Excel fraction straight through (num(), same null-safe helper every
// other mapper in this file already uses for a plain numeric column) instead of formatting it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Same hazard as dispatch-onhand-variance-local-watcher-ingest-2026-11-28.test.js: this script's
// module-scope `const sb = createClient(...)` runs on import regardless of which export is used,
// and an unmocked real client throws on Node 20 (no native WebSocket for realtime-js). Mocking
// the whole module (not just stubbing env vars) avoids that construction entirely.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));

// Copied from supabase/schema-labor-analysis-exceptions-email.sql's own DDL, not derived from the
// code under test (same discipline as every other WRITE SIDE test in this repo) -- tenant_id is
// excluded since it has a DB default and no mapper in this file ever sets it.
const REAL_LABOR_EXCEPTIONS_DETAIL_COLUMNS = new Set([
  'loc', 'date', 'geid', 'employee', 'exception', 'exception_time', 'is_manager_authorized',
  'act_start', 'act_end', 'sch_start', 'sch_end', 'shift_length', 'updated_at',
]);

describe('WRITE SIDE — qsrsoft-email-parse.mjs mapLaborExceptionsDetail vs. the real schema', () => {
  let m;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    m = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  // Shape exactly as parseLaborExceptionsDetail (src/parsers/index.js) produces it -- a raw
  // Excel time-of-day fraction, 0-1, straight off the cell (12:02 PM ≈ 0.50138...).
  const detailRow = {
    loc: '3708', date: new Date('2026-11-27T12:00:00'), geid: 'G12345', employee: 'Jane Doe',
    exception: 'Late In', exceptionTime: new Date('2026-11-27T18:02:00Z'),
    isManagerAuthorized: true,
    actStart: 0.5013888888888889, actEnd: 0.9166666666666666,
    schStart: 0.4791666666666667, schEnd: 0.9166666666666666,
    shiftLength: 0.4375,
  };

  it('builds a payload keyed only by real labor_exceptions_detail_daily columns', () => {
    const payload = m.mapLaborExceptionsDetail(detailRow);
    for (const key of Object.keys(payload)) {
      expect(REAL_LABOR_EXCEPTIONS_DETAIL_COLUMNS.has(key)).toBe(true);
    }
  });

  it('passes act_start/act_end/sch_start/sch_end/shift_length through as the RAW numeric fraction, never a formatted string', () => {
    const payload = m.mapLaborExceptionsDetail(detailRow);
    expect(payload.act_start).toBe(0.5013888888888889);
    expect(payload.act_end).toBe(0.9166666666666666);
    expect(payload.sch_start).toBe(0.4791666666666667);
    expect(payload.sch_end).toBe(0.9166666666666666);
    expect(payload.shift_length).toBe(0.4375);
    for (const key of ['act_start', 'act_end', 'sch_start', 'sch_end', 'shift_length']) {
      expect(typeof payload[key]).toBe('number');
    }
  });

  it('this is the exact live failure this fix closes: the old behavior produced an "HH:MM" string a numeric column rejects', () => {
    // Regression guard, not a desired behavior -- documents what the pre-fix code emitted for
    // this same input, so this test would fail again if the formatting bug were reintroduced.
    const payload = m.mapLaborExceptionsDetail(detailRow);
    expect(payload.act_start).not.toBe('12:02');
    expect(typeof payload.act_start).not.toBe('string');
  });

  it('null/undefined time fields map to null, not NaN or a formatted string', () => {
    const payload = m.mapLaborExceptionsDetail({ ...detailRow, actStart: null, actEnd: undefined });
    expect(payload.act_start).toBeNull();
    expect(payload.act_end).toBeNull();
  });
});
