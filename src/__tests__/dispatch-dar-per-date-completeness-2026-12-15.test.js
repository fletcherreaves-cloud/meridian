// @ts-nocheck
// withDarAutoFallback (src/lib/supabase.js) -- tier 2 (LifeLenz DAR) vs tier 3 (dar_rows manual) is
// chosen PER DATE on completeness (v6.148), not "tier 2 wins whenever it has any row".
//
// Owner report 2026-12-15: Performance Trends read Nov -7.47% / Dec MTD -12.51% while the owner's
// own Operations Report says Nov +2.42% / Dec MTD +4.22%. Measured live: lifelenz_dar is PARTIAL on
// most post-pause days (e.g. 336 of 672 expected store-hour rows on 2026-12-07, $132K of a true
// $297K) but matches the Operations Report to within $50 on the days it is complete; dar_rows (the
// owner's daily manual upload) matched the Operations Report to <0.1% every day checked. The old
// rule returned the partial LifeLenz rows for the whole window and never looked at dar_rows.
// dar_rows also carries two granularities (hourly in Nov, 15-minute in Dec) that every consumer
// expects collapsed to hourly end-time slots.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const __fakeConfig = {};
function mkBuilder(table) {
  const cfg = __fakeConfig[table] || { rows: [] };
  const filters = [];
  let rangeArgs = null, headMode = false;
  const builder = {
    select(_c, opts) { if (opts && opts.head) headMode = true; return builder; },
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
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => mkBuilder(t) }) }));

let withDarAutoFallback, _collapseManualToHourly, loadDailyActivityRangeForStore;
beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  ({ withDarAutoFallback, _collapseManualToHourly, loadDailyActivityRangeForStore } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.unstubAllEnvs(); });

// One LifeLenz row per hour for `hours` consecutive hours starting 06:00 UTC on `dt`, $100 each.
const llDay = (dt, hours, loc = '0003708') => Array.from({ length: hours }, (_, h) => ({
  loc, dt, start_time: new Date(Date.parse(dt + 'T06:00:00Z') + h * 3600000).toISOString(),
  net_sales: 100, transactions: 10, avg_dt_service_time: 200, avg_fc_service_time: 300, avg_mfy_service_time: 100,
  actual_punch_hours: 1, labour_percentage_of_sales: 20, updated_at: dt + 'T20:00:00Z',
}));
// Hourly manual upload, 24 slots, $500 each ($12,000 / day).
const manualHourly = (dt, loc = '3708') => Array.from({ length: 24 }, (_, i) => ({
  loc, date: dt, hour: String((i + 5) % 24 || 24).padStart(2, '0') + ':00', sales: 500, gc: 50,
  oepe: 200, r2p: 40, ctp: 20, check_avg: 10,
}));
const sum = (rows, f = 'product_sales') => rows.reduce((a, r) => a + (r[f] || 0), 0);
const slotsOf = (rows) => rows.map(r => r.hour_slot);

describe('withDarAutoFallback -- per-date completeness (2026-12-15)', () => {
  it('PARTIAL LifeLenz day + complete manual day -> the manual day wins (the live Nov/Dec bug)', async () => {
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-07', 12) };   // $1,200 of a true $12,000
    __fakeConfig.dar_rows = { rows: manualHourly('2026-12-07') };
    const out = await withDarAutoFallback([], { startDt: '2026-12-07', endDt: '2026-12-07' });
    expect(out.every(r => r._src === 'manual')).toBe(true);
    expect(sum(out)).toBe(12000);
    expect(out.length).toBe(24);
  });

  it('COMPLETE LifeLenz day keeps priority over manual (auto-first is preserved where auto is whole)', async () => {
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-11', 24) };
    __fakeConfig.dar_rows = { rows: manualHourly('2026-12-11') };
    const out = await withDarAutoFallback([], { startDt: '2026-12-11', endDt: '2026-12-11' });
    expect(out.every(r => r._src === 'lifelenz')).toBe(true);
    expect(sum(out)).toBe(2400);
  });

  it('a window mixing both: each DATE takes its own best source, nothing double-counted', async () => {
    __fakeConfig.lifelenz_dar = { rows: [...llDay('2026-12-10', 8), ...llDay('2026-12-11', 24)] };
    __fakeConfig.dar_rows = { rows: [...manualHourly('2026-12-10'), ...manualHourly('2026-12-11')] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-10', endDt: '2026-12-11' });
    const d10 = out.filter(r => r.dt === '2026-12-10'), d11 = out.filter(r => r.dt === '2026-12-11');
    expect(d10.every(r => r._src === 'manual')).toBe(true);
    expect(sum(d10)).toBe(12000);
    expect(d11.every(r => r._src === 'lifelenz')).toBe(true);
    expect(sum(d11)).toBe(2400);
  });

  it('a date LifeLenz has NO rows for at all is filled from manual (old rule dropped it)', async () => {
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-11', 24) };
    __fakeConfig.dar_rows = { rows: manualHourly('2026-12-09') };
    const out = await withDarAutoFallback([], { startDt: '2026-12-09', endDt: '2026-12-11' });
    expect(sum(out.filter(r => r.dt === '2026-12-09'))).toBe(12000);
    expect(sum(out.filter(r => r.dt === '2026-12-11'))).toBe(2400);
  });

  it('partial LifeLenz with NO manual for that date still returns the partial LifeLenz rows (better than nothing)', async () => {
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-07', 12) };
    __fakeConfig.dar_rows = { rows: [] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-07', endDt: '2026-12-07' });
    expect(out.length).toBe(12);
    expect(out.every(r => r._src === 'lifelenz')).toBe(true);
  });

  it('tier 1 rows still short-circuit everything (unchanged contract)', async () => {
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-07', 24) };
    const tier1 = [{ loc: '0003708', dt: '2026-12-07', hour_slot: '12:00', product_sales: 5 }];
    expect(await withDarAutoFallback(tier1, { startDt: '2026-12-07', endDt: '2026-12-07' })).toBe(tier1);
  });

  it('scopes the manual read to the requested locs', async () => {
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: [...manualHourly('2026-12-07', '3708'), ...manualHourly('2026-12-07', '5183')] };
    const out = await withDarAutoFallback([], { startDt: '2026-12-07', endDt: '2026-12-07', locs: ['3708'] });
    expect(new Set(out.map(r => r.loc))).toEqual(new Set(['3708']));
    expect(sum(out)).toBe(12000);
  });
});

describe('manual 15-minute rows collapse to hourly end-time slots', () => {
  const q = (hour, sales, gc, oepe) => ({ _src: 'manual', loc: '3708', dt: '2026-12-10', hour_slot: hour, product_sales: sales, prod_sales_scrubbed: sales, trans_scrubbed: gc, _mdOepeSec: oepe });

  it('05:15/05:30/05:45/06:00 -> one 06:00 slot, sales and GC summed', () => {
    const out = _collapseManualToHourly([q('05:15', 10, 1), q('05:30', 20, 2), q('05:45', 30, 3), q('06:00', 40, 4)]);
    expect(out.length).toBe(1);
    expect(out[0].hour_slot).toBe('06:00');
    expect(out[0].product_sales).toBe(100);
    expect(out[0].trans_scrubbed).toBe(10);
  });

  it('OEPE is guest-count-weighted, not summed or simply averaged', () => {
    const out = _collapseManualToHourly([q('05:15', 10, 1, 100), q('05:30', 10, 3, 200)]);
    expect(out[0]._mdOepeSec).toBeCloseTo((100 * 1 + 200 * 3) / 4, 6);
  });

  it('rows already on hourly slots pass through untouched (same references)', () => {
    const rows = [q('06:00', 10, 1), q('07:00', 20, 2)];
    const out = _collapseManualToHourly(rows);
    expect(out.length).toBe(2);
    expect(out[0]).toBe(rows[0]);
  });

  it('past-midnight business-day slots keep the 24..28 convention (04:15 -> 05:00, 24:30 -> 25:00)', () => {
    const out = _collapseManualToHourly([q('04:15', 1, 1), q('24:30', 2, 1)]);
    expect(slotsOf(out).sort()).toEqual(['05:00', '25:00']);
  });

  it('a 96-slot day collapses to 24 and keeps its total', async () => {
    const quarters = [];
    for (let h = 4; h < 28; h++) for (const m of ['15', '30', '45']) quarters.push({ loc: '3708', date: '2026-12-10', hour: `${String(h).padStart(2, '0')}:${m}`, sales: 10, gc: 1 });
    for (let h = 5; h <= 28; h++) quarters.push({ loc: '3708', date: '2026-12-10', hour: `${String(h).padStart(2, '0')}:00`, sales: 10, gc: 1 });
    expect(quarters.length).toBe(96);
    __fakeConfig.lifelenz_dar = { rows: [] };
    __fakeConfig.dar_rows = { rows: quarters };
    const out = await withDarAutoFallback([], { startDt: '2026-12-10', endDt: '2026-12-10' });
    expect(out.length).toBe(24);
    expect(sum(out)).toBe(960);
  });
});

describe('through a real consumer loader', () => {
  it('loadDailyActivityRangeForStore: partial LifeLenz + complete manual -> returns the manual day', async () => {
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: llDay('2026-12-07', 12) };
    __fakeConfig.dar_rows = { rows: manualHourly('2026-12-07') };
    const rows = await loadDailyActivityRangeForStore('3708', '2026-12-07', '2026-12-07');
    expect(sum(rows)).toBe(12000);
    expect(rows.every(r => r._src === 'manual')).toBe(true);
  });
});
