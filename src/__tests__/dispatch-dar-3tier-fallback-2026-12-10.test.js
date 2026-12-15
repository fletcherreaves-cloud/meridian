// @ts-nocheck
// Dispatch 2026-12-10 — qsr_daily_activity-shaped hour-slot readers get a proper 3-tier
// auto-first fallback chain (owner report: Speed of Service showing "No DT data found" for
// 12/09/2026). Root cause (already traced, see CLAUDE.md + memory/project-qsrsoft-daily-
// activity.md): qsr_daily_activity's own QSRSoft credential-login pull has been schedule-paused
// since 2026-11-16 for QSRSoft Operator Security Notice compliance (a deliberate, owner-directed
// pause, NOT an outage) — loadDailyActivity()/App.js's refreshDar() already fell back to
// LifeLenz DAR for exactly this (task #187), but loadDtHistory (and several siblings) queried
// qsr_daily_activity directly with no fallback at all.
//
// This file tests the new shared helper (src/lib/supabase.js's withDarAutoFallback +
// darRowsToDailyActivityShape) in isolation (each tier individually, and the full chain with
// tier1 empty/tier2 empty/both empty) AND through a real call site (loadDtHistory AND
// loadDailyActivityRangeForStore) — per CLAUDE.md's "would this verification still pass if the
// change were reverted?" rule, a helper-only test can't tell "wired in" from "written but never
// called", so at least one test here exercises the real production loader end to end against a
// mocked Postgrest-shaped Supabase client, not just the helper function directly.
//
// IMPORTANT: this suite never touches, dispatches, or asserts anything about
// qsrsoft-dar-pull.yml / scripts/qsrsoft-dar-pull.mjs itself — qsr_daily_activity is tested here
// purely as a READ source that may legitimately be empty (by design), never as something that
// should be "fixed" by re-triggering the pull.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── Generic Postgrest-shaped builder mock ────────────────────────────────────────────────────
// Serves every table this suite touches (qsr_daily_activity, lifelenz_dar, dar_rows) through one
// implementation: supports the head-count + range-paging shape _pagedParallel uses (loadDtHistory's
// tier 1) AND the plain select/filter/range shape fetchAll uses (loadLifeLenzDar/loadDarRows/
// loadDailyActivityRangeForStore) — a fresh builder (and fresh filter state) per `supabase.from(table)`
// call, matching real supabase-js/_pagedParallel's own per-page `supabase.from(table)...` calls.
const __fakeConfig = {};
function mkBuilder(table) {
  const cfg = __fakeConfig[table] || { rows: [] };
  const filters = [];
  let rangeArgs = null, headMode = false;
  const builder = {
    select(_cols, opts) { if (opts && opts.head) headMode = true; return builder; },
    order() { return builder; },
    eq(col, val) { filters.push(r => String(r[col]) === String(val)); return builder; },
    gte(col, val) { filters.push(r => r[col] >= val); return builder; },
    lte(col, val) { filters.push(r => r[col] <= val); return builder; },
    gt(col, val) { filters.push(r => (r[col] || 0) > val); return builder; },
    in(col, vals) { filters.push(r => vals.includes(r[col])); return builder; },
    range(from, to) { rangeArgs = [from, to]; return builder; },
    limit() { return builder; },
    single() { return builder; },
    then(resolve, reject) {
      const matched = (cfg.rows || []).filter(r => filters.every(f => f(r)));
      const result = headMode
        ? { count: matched.length, error: null, data: null }
        : { data: rangeArgs ? matched.slice(rangeArgs[0], rangeArgs[1] + 1) : matched, error: null };
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return builder;
}
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (t) => mkBuilder(t) }),
}));

let withDarAutoFallback, darRowsToDailyActivityShape, lifelenzDarToDailyActivityShape, loadDtHistory, loadDailyActivityRangeForStore;
beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  ({ withDarAutoFallback, darRowsToDailyActivityShape, lifelenzDarToDailyActivityShape, loadDtHistory, loadDailyActivityRangeForStore } =
    await import('../lib/supabase.js'));
});
afterEach(() => { vi.unstubAllEnvs(); });

// Real loadLifeLenzDar() output shape (post-mapping) — same fixture convention as
// dispatch-liveops-lifelenz-dar-fallback-2026-11-21.test.js.
function llDbRow(overrides = {}) {
  return {
    loc: '0003708', dt: '2026-12-09', start_time: '2026-12-09T12:00:00+00:00',
    net_sales: 314.79, transactions: 41,
    avg_dt_service_time: 232, avg_fc_service_time: 601, avg_mfy_service_time: 152,
    actual_punch_hours: 3.97, labour_percentage_of_sales: 18.3,
    updated_at: '2026-12-09T18:23:39.607+00:00',
    ...overrides,
  };
}
// Real dar_rows DB row shape (src/lib/supabase.js's saveDarRows upsert payload / loadDarRows read).
function manualDbRow(overrides = {}) {
  return {
    loc: '3708', date: '2026-12-09', hour: '12:00',
    oepe: 210, oepe_pk: 0, r2p: 45, ctp: 18, sales: 410.5, gc: 52, check_avg: 7.89,
    ...overrides,
  };
}

describe('darRowsToDailyActivityShape', () => {
  it('maps the coarse dar_rows shape into qsr_daily_activity-shaped rows, tagged _src:"manual"', () => {
    const [out] = darRowsToDailyActivityShape([{
      loc: '3708', date: new Date('2026-12-09T00:00:00'), hour: '12:00',
      oepe: 210, r2p: 45, ctp: 18, sales: 410.5, gc: 52,
    }]);
    expect(out._src).toBe('manual');
    expect(out.loc).toBe('3708');
    expect(out.dt).toBe('2026-12-09');
    expect(out.hour_slot).toBe('12:00');
    expect(out.product_sales).toBe(410.5);
    expect(out.prod_sales_scrubbed).toBe(410.5);
    expect(out.trans_scrubbed).toBe(52);
    expect(out._mdOepeSec).toBe(210);
    expect(out._mdR2pSec).toBe(45);
    expect(out._mdCtpSec).toBe(18);
  });

  it('accepts a plain string date (loadDarRows always returns a Date, but this should not assume that)', () => {
    const [out] = darRowsToDailyActivityShape([{ loc: '3708', date: '2026-12-09', hour: '06:00', sales: 1, gc: 1 }]);
    expect(out.dt).toBe('2026-12-09');
  });

  it('does NOT fabricate raw station legs (dt_untilserve/dt_trans_cnt/etc.) this upload never carries', () => {
    const [out] = darRowsToDailyActivityShape([{ loc: '3708', date: '2026-12-09', hour: '06:00', sales: 1, gc: 1 }]);
    expect(out.dt_untilserve).toBeUndefined();
    expect(out.dt_trans_cnt).toBeUndefined();
    expect(out.fc_untilserve).toBeUndefined();
    expect(out.mfy1_untilserve).toBeUndefined();
  });

  it('returns [] for null/empty input', () => {
    expect(darRowsToDailyActivityShape(null)).toEqual([]);
    expect(darRowsToDailyActivityShape([])).toEqual([]);
  });
});

describe('withDarAutoFallback — tier 1 (real data already present)', () => {
  it('returns tier1Rows unchanged and never queries lifelenz_dar or dar_rows when tier1 has rows', async () => {
    __fakeConfig.lifelenz_dar = { rows: [llDbRow()] };
    __fakeConfig.dar_rows = { rows: [manualDbRow()] };
    const tier1 = [{ loc: '0003708', dt: '2026-12-09', hour_slot: '12:00', dt_trans_cnt: 5 }];
    const out = await withDarAutoFallback(tier1, { startDt: '2026-12-09', endDt: '2026-12-09' });
    expect(out).toBe(tier1); // same reference -- never re-wrapped or re-fetched
    expect(out.some(r => r._src)).toBe(false); // real rows carry no _src tag
  });
});

describe('withDarAutoFallback — tier 2 (LifeLenz DAR)', () => {
  it('falls back to LifeLenz DAR, tagged _src:"lifelenz", when tier1 is empty and LifeLenz covers the day COMPLETELY', async () => {
    // v6.147: tier 2 beats tier 3 per DATE only when LifeLenz carries the whole day (every store x
    // 24 hours). A partial LifeLenz day now yields to the manual upload -- see
    // dispatch-dar-per-date-completeness-2026-12-15.test.js for that half of the contract.
    const fullDay = Array.from({ length: 24 }, (_, h) => llDbRow({
      start_time: new Date(Date.UTC(2026, 11, 9, 6 + h, 0, 0)).toISOString(),
    }));
    __fakeConfig.lifelenz_dar = { rows: fullDay };
    __fakeConfig.dar_rows = { rows: [manualDbRow()] }; // present too -- complete tier 2 must win, not tier 3
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09' });
    expect(out.length).toBe(24);
    expect(out.every(r => r._src === 'lifelenz')).toBe(true);
    expect(out[0].loc).toBe('3708'); // loadLifeLenzDar strips the padding
    expect(out[0]._llOepeSec).toBe(232);
  });

  it('respects the hourSlots filter against the lifelenz tier', async () => {
    // 12:00 UTC on 2026-12-09 is 6am Central -> hour_slot "07:00" (CLAUDE.md's hour_slot
    // convention; see _lifelenzDarHourSlot). Scoping to only "05:00" should exclude it.
    __fakeConfig.lifelenz_dar = { rows: [llDbRow({ start_time: '2026-12-09T12:00:00+00:00' })] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09', hourSlots: ['05:00'] });
    expect(out.length).toBe(0);
  });
});

describe('withDarAutoFallback — tier 3 (dar_rows manual upload, last resort)', () => {
  it('falls back to dar_rows, tagged _src:"manual", only when BOTH auto tiers are empty', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [manualDbRow()] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09' });
    expect(out.length).toBe(1);
    expect(out[0]._src).toBe('manual');
    expect(out[0].loc).toBe('3708');
    expect(out[0]._mdOepeSec).toBe(210);
  });

  it('filters tier 3 by loc', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [manualDbRow({ loc: '3708' }), manualDbRow({ loc: '5183' })] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09', locs: ['3708'] });
    expect(out.length).toBe(1);
    expect(out[0].loc).toBe('3708');
  });

  it('filters tier 3 by date window', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [manualDbRow({ date: '2026-11-01' }), manualDbRow({ date: '2026-12-09' })] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09' });
    expect(out.length).toBe(1);
    expect(out[0].dt).toBe('2026-12-09');
  });

  it('filters tier 3 by hourSlots', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [manualDbRow({ hour: '06:00' }), manualDbRow({ hour: '12:00' })] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', hourSlots: ['06:00'] });
    expect(out.length).toBe(1);
    expect(out[0].hour_slot).toBe('06:00');
  });
});

describe('withDarAutoFallback — all three tiers empty', () => {
  it('returns [] when tier1, tier2, and tier3 all have nothing for the window', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-09' });
    expect(out).toEqual([]);
  });

  it('returns [] (not a throw) when tier1Rows is null', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [] };
    const out = await withDarAutoFallback(null, { startDt: '2026-12-09' });
    expect(out).toEqual([]);
  });
});

// ── Real call sites ──────────────────────────────────────────────────────────────────────────
describe('loadDtHistory — real call site (the owner-reported Speed of Service gap)', () => {
  it('falls back to LifeLenz DAR when qsr_daily_activity has nothing for the window', async () => {
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: [llDbRow({ dt: '2026-12-09', start_time: '2026-12-09T12:00:00+00:00' })] };
    __fakeConfig.dar_rows = { rows: [] };
    const out = await loadDtHistory({ s: '2026-12-09', e: '2026-12-09' });
    expect(out.length).toBe(1);
    expect(out[0]._src).toBe('lifelenz');
  });

  it('falls all the way through to the dar_rows manual upload when both auto tiers are empty', async () => {
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [manualDbRow({ date: '2026-12-09' })] };
    const out = await loadDtHistory({ s: '2026-12-09', e: '2026-12-09' });
    expect(out.length).toBe(1);
    expect(out[0]._src).toBe('manual');
  });

  it('prefers real qsr_daily_activity rows over either fallback tier when tier 1 has data', async () => {
    const realRow = { loc: '0003708', dt: '2026-12-09', hour_slot: '12:00', dt_untilserve: 1000, dt_untilstore: 0, dt_heldtime: 0, dt_trans_cnt: 5 };
    __fakeConfig.qsr_daily_activity = { rows: [realRow] };
    __fakeConfig.lifelenz_dar = { rows: [llDbRow()] };
    __fakeConfig.dar_rows = { rows: [manualDbRow()] };
    const out = await loadDtHistory({ s: '2026-12-09', e: '2026-12-09' });
    expect(out.length).toBe(1);
    expect(out[0]._src).toBeUndefined();
    expect(out[0].dt_trans_cnt).toBe(5);
  });
});

describe('loadDailyActivityRangeForStore — real call site (Store Cockpit Labor & Scheduling)', () => {
  it('falls back to the manual dar_rows upload, scoped to the requested store, when both auto tiers are empty', async () => {
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = {
      rows: [manualDbRow({ loc: '3708', date: '2026-12-09' }), manualDbRow({ loc: '5183', date: '2026-12-09' })],
    };
    const out = await loadDailyActivityRangeForStore('3708', '2026-12-01', '2026-12-10');
    expect(out.length).toBe(1);
    expect(out[0]._src).toBe('manual');
    expect(out[0].loc).toBe('3708');
  });
});
