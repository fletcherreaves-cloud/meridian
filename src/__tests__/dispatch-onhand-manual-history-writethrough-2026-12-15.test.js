// @ts-nocheck
// Dispatch 2026-12-15 (production data check): `inv_count_sessions` and
// `qsr_onhand_item_history` both froze at 2026-11-17 (the QSRSoft Operator Security Notice
// compliance pause) even though `qsr_onhand` itself kept updating daily through today —
// confirmed live via direct Supabase queries. Root cause: deriveSessionRows()/
// deriveItemHistoryRows() (scripts/qsrsoft-onhand-pull.mjs) only ever ran inside that paused
// automated pull. The manual-upload fallback already wired into qsrsoft-email-parse.mjs's
// 'onhand' handler (2026-11-28) only ever wrote the rolling-latest qsr_onhand table itself —
// never the two append-only history tables those functions build — so Weekly Count Status /
// CountFobPulseTile's cycleCompliance / the Variance Trace drill-down all went blind to real
// counting activity happening through the manual fallback.
//
// Fix: the 'onhand' handler now re-reads the full current qsr_onhand snapshot for each
// (loc,period) it touched and feeds it through the SAME exported deriveSessionRows/
// deriveItemHistoryRows the automated pull uses, upserting into both history tables.
//
// This file verifies the REUSED functions' output against the real schema columns (same
// "copied from the DDL, not derived from the code under test" discipline
// dispatch-onhand-variance-local-watcher-ingest-2026-11-28.test.js already established for the
// sibling mapOnHandManual/mapVarianceManual mappers) — not a full main() integration test,
// since main() isn't exported and the storage/pending_reports plumbing around it is already
// covered by that same precedent file.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Same Node-20-WebSocket + process.exit(1)-on-missing-env hazards as the sibling file —
// identical guards, same precedent.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));

// Copied directly from supabase/schema-inv-count-sessions.sql / schema-qsr-onhand-item-
// history-2026-11-10.sql's own CREATE TABLE column lists (tenant_id/first_seen are DB-side
// defaults, never set by either derive function) — not derived from the code under test.
const REAL_INV_COUNT_SESSIONS_COLUMNS = new Set([
  'loc', 'count_date', 'cls', 'period', 'items_counted', 'class_total', 'covered',
  'session_kind', 'missing_items', 'tenant_id', 'first_seen', 'updated_at',
]);
const REAL_QSR_ONHAND_ITEM_HISTORY_COLUMNS = new Set([
  'loc', 'count_date', 'wrin', 'period', 'descr', 'cls', 'cases', 'packs', 'loose',
  'total_units', 'unit_price', 'on_hand_amt', 'tenant_id', 'first_seen', 'updated_at',
]);

describe('WRITE-THROUGH — qsrsoft-email-parse.mjs reuses the automated pull\'s history derivation', () => {
  let onhandModule, emailParseModule;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    onhandModule = await import('../../scripts/lib/eom-count-shared.mjs');
    emailParseModule = await import('../../scripts/qsrsoft-email-parse.mjs');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('qsrsoft-onhand-pull.mjs exports deriveSessionRows alongside the already-exported deriveItemHistoryRows', () => {
    expect(typeof onhandModule.deriveSessionRows).toBe('function');
    expect(typeof onhandModule.deriveItemHistoryRows).toBe('function');
  });

  it('qsrsoft-email-parse.mjs imports without throwing now that it cross-imports qsrsoft-onhand-pull.mjs (same precedent as the digest scripts)', () => {
    expect(emailParseModule.HANDLERS.onhand).toBeTruthy();
  });

  // Same qsr_onhand row shape mapOnHandManual() produces / the automated pull reads back.
  const fullSnapshot = [
    { loc: '0005183', period: '2026-12', wrin: '00001-705', descr: 'BUN/REG BB 3.1', cls: 'Food', cases: 84, packs: 0, loose: 7, total_units: 5047, unit_price: 0.1656, on_hand_amt: 835.53, last_counted: '2026-12-04' },
    { loc: '0005183', period: '2026-12', wrin: '00002-100', descr: 'PATTY 10:1', cls: 'Food', cases: 10, packs: 0, loose: 0, total_units: 600, unit_price: 0.5, on_hand_amt: 300, last_counted: '2026-12-04' },
    { loc: '0005183', period: '2026-12', wrin: '00010-900', descr: 'KETCHUP PKT', cls: 'Condiment', cases: 3, packs: 0, loose: 0, total_units: 900, unit_price: 0.03, on_hand_amt: 27, last_counted: '2026-12-04' },
  ];

  it('deriveSessionRows() output is keyed only by real inv_count_sessions columns', () => {
    const rows = onhandModule.deriveSessionRows('0005183', '2026-12', fullSnapshot);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const key of Object.keys(row)) expect(REAL_INV_COUNT_SESSIONS_COLUMNS.has(key)).toBe(true);
    }
  });

  it('deriveItemHistoryRows() output is keyed only by real qsr_onhand_item_history columns', () => {
    const rows = onhandModule.deriveItemHistoryRows('0005183', '2026-12', fullSnapshot);
    expect(rows.length).toBe(3); // one per item, all counted on the same date
    for (const row of rows) {
      for (const key of Object.keys(row)) expect(REAL_QSR_ONHAND_ITEM_HISTORY_COLUMNS.has(key)).toBe(true);
    }
  });

  it('a manual-upload-only (loc,period) with no real pull history still produces a real session row (the exact gap this fix closes)', () => {
    // Simulates the live incident: qsr_onhand has fresh manual-fallback rows for December, but
    // inv_count_sessions has nothing past 2026-11-17 — deriveSessionRows must still produce a
    // real, upsertable row from December's manual snapshot alone.
    const rows = onhandModule.deriveSessionRows('0005183', '2026-12', fullSnapshot);
    const foodRow = rows.find(r => r.cls === 'Food' && r.count_date === '2026-12-04');
    expect(foodRow).toBeTruthy();
    expect(foodRow.items_counted).toBe(2);
    expect(foodRow.class_total).toBe(2);
    expect(foodRow.covered).toBe(true);
  });
});
