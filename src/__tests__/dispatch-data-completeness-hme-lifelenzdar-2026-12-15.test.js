// @vitest-environment node
// @ts-nocheck
// Dispatch 2026-12-15 (production data check): hme_dt_daily (confirmed live covering only 24 of
// 27 active stores, missing 0035242/0037566/0044689) and lifelenz_dar (now the PRIMARY live Net
// Sales/GC source district-wide while qsrActSummaryRows stays frozen for the QSRSoft compliance
// pause) had ZERO completeness-ledger coverage before this — a silent per-store gap in either
// one went completely unwatched. Adding them reuses check-data-completeness.mjs's existing
// (loc,date) presence machinery verbatim (same shape as the two pre-existing qsr_service_stats/
// qsr_daily_activity entries) — this file only verifies the STREAMS registration itself, since
// checkStream()'s own wire-protocol logic is already exercised generically by
// dispatch-completeness-paused-coalescing-2026-12-02.test.js.
import { describe, it, expect, vi } from 'vitest';
// check-data-completeness.mjs calls createClient(...) for real at module scope. Unmocked, on
// Node 20 (CI's "verify (20)" job) that throws synchronously ("Node.js 20 detected without
// native WebSocket support") since its realtime-js sub-client needs a native WebSocket that
// doesn't exist pre-Node 22 — same hazard, same fix, as dispatch-onhand-variance-local-watcher-
// ingest-2026-11-28.test.js's identical guard for qsrsoft-email-parse.mjs.
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));
import { STREAMS } from '../../scripts/check-data-completeness.mjs';

describe('check-data-completeness.mjs STREAMS — hme_dt_daily / lifelenz_dar coverage (dispatch 2026-12-15)', () => {
  it('registers hme_dt_daily with the real table/column shape and no pausedKey (HME is not QSRSoft-paused)', () => {
    const s = STREAMS.find(x => x.name === 'hme_dt_daily');
    expect(s).toMatchObject({ table: 'hme_dt_daily', locCol: 'loc', dateCol: 'dt' });
    expect(s.pausedKey).toBeUndefined();
  });

  it('registers lifelenz_dar with the real table/column shape and no pausedKey (also unpaused)', () => {
    const s = STREAMS.find(x => x.name === 'lifelenz_dar');
    expect(s).toMatchObject({ table: 'lifelenz_dar', locCol: 'loc', dateCol: 'dt' });
    expect(s.pausedKey).toBeUndefined();
  });

  it('does not disturb the two pre-existing, already-tested entries', () => {
    expect(STREAMS.find(x => x.name === 'qsr_service_stats')).toMatchObject({ pausedKey: 'opsService' });
    expect(STREAMS.find(x => x.name === 'qsr_daily_activity')).toMatchObject({ pausedKey: 'dar' });
  });
});
