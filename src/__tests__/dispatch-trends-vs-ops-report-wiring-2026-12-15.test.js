// @ts-nocheck
// Performance Trends (Email Summary) vs the owner's Operations Reports, Nov 2026 and Dec 1-14 2026 --
// the four residual gaps measured 2026-12-15 (memory/finding-trends-vs-ops-report-wiring-2026-12-15.md).
// Fixture = live service-role rows (narrow reads) + the owner's Operations Report exports.
//
//   Sales / GC   loadQsrActSummary's post-pause tail: (a) LifeLenz "complete by row count" day with a
//                store's hours zero-filled, (b) LifeLenz `transactions` runs +1.9% over STW GC,
//                (c) dar_rows hourly+15-minute overlay (1.75x) that the repair now undoes.
//   Labor %      qsr_labor_summary is frozen at 11-17 -> no $ numerator -> flat mean of store-day %.
//   FOB %        qsr_fob frozen at the 11-17 snapshot; Contributors rows have no sales base.
// Every test goes through the real consumer (loadQsrActSummary / computeScopeSummary), not just the
// helper, so deleting the wiring fails it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'trends-vs-ops-report-wiring-2026-12-15.json'), 'utf8'));

// ── filter-applying fake Supabase (same shape dispatch-dar-per-date-completeness uses) ──
const __fakeConfig = {};
function mkBuilder(table) {
  const cfg = __fakeConfig[table] || { rows: [] };
  const filters = [];
  let rangeArgs = null;
  const builder = {
    select() { return builder; }, order() { return builder; }, limit() { return builder; },
    eq(c, v) { filters.push(r => String(r[c]) === String(v)); return builder; },
    gte(c, v) { filters.push(r => r[c] >= v); return builder; },
    lte(c, v) { filters.push(r => r[c] <= v); return builder; },
    gt(c, v) { filters.push(r => (r[c] || 0) > v); return builder; },
    in(c, vs) { filters.push(r => vs.includes(r[c])); return builder; },
    range(a, b) { rangeArgs = [a, b]; return builder; },
    then(resolve, reject) {
      const m = (cfg.rows || []).filter(r => filters.every(f => f(r)));
      return Promise.resolve({ data: rangeArgs ? m.slice(rangeArgs[0], rangeArgs[1] + 1) : m, error: null }).then(resolve, reject);
    },
  };
  return builder;
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t) => mkBuilder(t) }) }));

let loadQsrActSummary, repairDarHourlyOverlay, _pickQsrBasisByStoreDay, _collapseManualToHourly, darRowsToDailyActivityShape;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T15:00:00Z'));
  for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ({ loadQsrActSummary, repairDarHourlyOverlay, _pickQsrBasisByStoreDay, _collapseManualToHourly, darRowsToDailyActivityShape } = await import('../lib/supabase.js'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const dayOf = r => r.date.toISOString().slice(0, 10);
const darRow = ([date, hour, sales, gc], loc = '5985') => ({ loc, date, hour, sales, gc });
const llRow = ([dt, start_time, net_sales, transactions, missing_actuals], loc = '0005985') => ({
  loc, dt, start_time, net_sales, transactions, missing_actuals: !!missing_actuals,
  avg_dt_service_time: null, avg_fc_service_time: null, avg_mfy_service_time: null, actual_punch_hours: 1, labour_percentage_of_sales: null,
});
const rollupRow = (loc, dt) => ({ loc, dt, product_sales: 1000, transactions: 80 });

describe('dar_rows hourly+15-minute overlay (store 5985, live rows Dec 11-14)', () => {
  const raw = FIX.dar5985.map(r => ({ ...darRow(r), date: new Date(r[0] + 'T00:00:00') }));
  const totals = (rows, d) => {
    const s = _collapseManualToHourly(darRowsToDailyActivityShape(rows).filter(r => r.dt === d));
    return { sales: s.reduce((a, r) => a + r.product_sales, 0), gc: s.reduce((a, r) => a + r.trans_scrubbed, 0) };
  };
  it('unrepaired, Dec 12 sums to 1.75x the Operations Report (the measured defect)', () => {
    const t = totals(raw, '2026-12-12');
    expect(t.sales / FIX.or5985['2026-12-12'].sales).toBeGreaterThan(1.7);
  });
  it('repaired, Dec 12-14 reproduce the Operations Report to the dollar and the guest; Dec 11 (a genuine 15-minute day) is untouched', () => {
    const fixed = repairDarHourlyOverlay(raw);
    for (const d of ['2026-12-12', '2026-12-13', '2026-12-14']) {
      const t = totals(fixed, d);
      expect(Math.abs(t.sales - FIX.or5985[d].sales)).toBeLessThan(1);
      expect(t.gc).toBe(FIX.or5985[d].gc);
    }
    const d11 = totals(fixed, '2026-12-11');
    expect(d11.gc).toBe(FIX.or5985['2026-12-11'].gc);
    expect(fixed.filter(r => r.date.toISOString().slice(0, 10) === '2026-12-11').length).toBe(raw.filter(r => r.date.toISOString().slice(0, 10) === '2026-12-11').length);
  });
  it('an hourly-grain day (no quarter rows) is never touched', () => {
    const hourly = Array.from({ length: 24 }, (_, i) => ({ loc: '3708', date: new Date('2026-11-20T00:00:00'), hour: String(5 + i).padStart(2, '0') + ':00', sales: 500, gc: 40 }));
    expect(repairDarHourlyOverlay(hourly).length).toBe(24);
  });
});

describe('loadQsrActSummary tail: QSRSoft-basis Sales/GC per store-day (Dec 11-14 live rows, store 5985)', () => {
  function seed5985() {
    __fakeConfig.qsr_daily_activity_rollup = { rows: [rollupRow('0005985', '2026-11-17')] };
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: FIX.ll5985.map(r => llRow(r)) };
    __fakeConfig.dar_rows = { rows: FIX.dar5985.map(r => darRow(r)) };
  }
  it('every tail day equals the Operations Report: sales to the dollar, GC to the guest (LifeLenz is +1.9% GC and dar_rows is 1.75x on Dec 12-14)', async () => {
    seed5985();
    const rows = await loadQsrActSummary(400, {});
    const by = Object.fromEntries(rows.filter(r => r.loc === '5985').map(r => [dayOf(r), r]));
    for (const d of Object.keys(FIX.or5985)) {
      expect(Math.abs(by[d].sales - FIX.or5985[d].sales), d).toBeLessThan(5);
      expect(by[d].gc, d).toBe(FIX.or5985[d].gc);
    }
  });
  it('LifeLenz row count is not completeness: 24 rows with 13 zero-filled hours loses to a full dar_rows day (11-21, store 37566: $5,453 vs $12,386)', async () => {
    __fakeConfig.qsr_daily_activity_rollup = { rows: [rollupRow('0037566', '2026-11-17')] };
    __fakeConfig.qsr_daily_activity = { rows: [] };
    __fakeConfig.lifelenz_dar = { rows: FIX.ll37566_1121.map((r, i) => llRow([r[0], `2026-11-21T${String(6 + i % 18).padStart(2, '0')}:00:00Z`, r[1], r[2], r[3]], '0037566')) };
    const o = FIX.or37566_1121;
    __fakeConfig.dar_rows = { rows: Array.from({ length: 24 }, (_, i) => ({ loc: '37566', date: '2026-11-21', hour: String(5 + i).padStart(2, '0') + ':00', sales: o.sales / 24, gc: o.gc / 24 })) };
    const rows = await loadQsrActSummary(400, {});
    const d = rows.find(r => r.loc === '37566' && dayOf(r) === '2026-11-21');
    expect(d.sales).toBeCloseTo(o.sales, 0);
    expect(d.gc).toBeCloseTo(o.gc, 0);
  });
  it('a partial manual upload (10 of 24 hours, far short of LifeLenz) does NOT win; LifeLenz fills', () => {
    const ll = Array.from({ length: 24 }, (_, h) => ({ loc: '5985', dt: '2026-12-01', hour_slot: String(h), product_sales: 100, trans_scrubbed: 10 }));
    const manual = Array.from({ length: 10 }, (_, h) => ({ loc: '5985', dt: '2026-12-01', hour_slot: String(h), product_sales: 100, trans_scrubbed: 9 }));
    const out = _pickQsrBasisByStoreDay(manual, ll);
    expect(out.length).toBe(24);
    expect(out.every(r => r.trans_scrubbed === 10)).toBe(true);
  });
  it('store-days only one tier has pass straight through; manual wins a tie on a full, not-short day', () => {
    const mk = (loc, dt, n, sales, gc) => Array.from({ length: n }, (_, h) => ({ loc, dt, hour_slot: String(h), product_sales: sales, trans_scrubbed: gc }));
    const manual = [...mk('1', '2026-12-02', 24, 100, 9), ...mk('2', '2026-12-02', 24, 100, 9)];
    const ll = [...mk('2', '2026-12-02', 24, 100, 10), ...mk('3', '2026-12-02', 24, 100, 10)];
    const out = _pickQsrBasisByStoreDay(manual, ll);
    const gcOf = loc => out.filter(r => r.loc === loc).reduce((a, r) => a + r.trans_scrubbed, 0);
    expect(gcOf('1')).toBe(216);   // manual only
    expect(gcOf('2')).toBe(216);   // both -> manual (QSRSoft basis)
    expect(gcOf('3')).toBe(240);   // LifeLenz only
  });
});

// ── Labor % and FOB % through computeScopeSummary (the Email Summary's own function) ──
import { computeScopeSummary, scopeSummaryPeriods, fobSnapshotPeriod } from '../engine/trend-report.js';
import { metricSumRatio, metricDaily } from '../engine/metric-source.js';

function buildDs({ withFobRows = true, withContrib = true, withCtrlPct = true } = {}) {
  const mk = d => new Date(d + 'T00:00:00');
  const { dates, locs } = FIX.labor;
  const qsrActSummaryRows = [], opsLaborRows = [], glimpseRows = [], ctrlRows = [];
  for (const loc of Object.keys(locs)) {
    const L = locs[loc];
    dates.forEach((d, i) => {
      if (L.sales[i] != null) qsrActSummaryRows.push({ loc, date: mk(d), sales: L.sales[i] });
      if (L.glimpse[i] != null) glimpseRows.push({ loc, date: mk(d), laborPct: L.glimpse[i] });
      if (L.crew[i] != null) opsLaborRows.push({ loc, date: mk(d), laborDollar: Number(L.crew[i]) || 0, crewHrs: L.crewHrs[i] });
      if (L.actHrs[i] != null) ctrlRows.push({ loc, date: mk(d), actHrs: L.actHrs[i], laborPct: withCtrlPct ? L.ctrlPct[i] : undefined });
    });
  }
  const qsrFobRows = FIX.fob.qsr_fob
    .filter(r => withContrib || r[2] > 0)
    .map(([loc, date, prod, comp, raw, cond, emp, stat, unex]) => ({ loc, date, prodSalesAmt: prod, compWasteAmt: comp, rawWasteAmt: raw, condimentsAmt: cond, empMgrMealsAmt: emp, statVarianceAmt: stat, unexplainedAmt: unex }));
  const fobRows = withFobRows ? FIX.fob.fob_rows.map(([loc, date, sales, fobPct]) => ({ loc, date: mk(date), sales, fobPct })) : [];
  return { qsrActSummaryRows, opsLaborRows, glimpseRows, ctrlRows, qsrFobRows, fobRows };
}
const ALL_LOCS = Object.keys(FIX.labor.locs);
const periodsAt = scopeSummaryPeriods('2026-12-14');
const row = (out, key) => out.find(p => p.key === key);

describe('Labor % (Operations Report: Nov 21.483%, Dec 1-14 20.997% = Σ punched $ ÷ Σ product sales)', () => {
  it('Dec 1-14 is a sales-weighted rate, not the flat mean of store-day percentages (21.50%) -- and ctrlRows-first lands on the Operations Report', () => {
    const out = computeScopeSummary(buildDs(), [], ALL_LOCS, periodsAt);
    const dec = row(out, 'mtd').laborPct;
    expect(Math.abs(dec - 0.20997)).toBeLessThan(0.0003);
  });
  it('without the settled-first ctrlRows leg (Glimpse-led chain) the weighted fallback is still within 0.1 pt, the flat mean was 0.5 pt off', () => {
    const dec = row(computeScopeSummary(buildDs({ withCtrlPct: false }), [], ALL_LOCS, periodsAt), 'mtd').laborPct;
    expect(Math.abs(dec - 0.20997)).toBeLessThan(0.0010);
  });
  it('Nov counts the whole month (11-17 stub vetoed, 11-18..30 reconstructed), not only the 16 days that still have a $ numerator', () => {
    const ds = buildDs();
    const sr = metricSumRatio(ds, ALL_LOCS, { s: '2026-11-01', e: '2026-11-30' }, 'laborPct');
    expect(sr.n).toBeGreaterThan(780);                 // 459 store-days before the fix (Nov 1-16 only)
    expect(sr.denSum).toBeGreaterThan(9.0e6);          // ~$9.12M of the month's $9.13M, was ~$4.7M
    const nov = row(computeScopeSummary(ds, [], ALL_LOCS, periodsAt), 'm-2026-11').laborPct;
    expect(Math.abs(nov - 0.21483)).toBeLessThan(0.0006);
  });
  it('ctrlRows leads the daily chain (settled-first, owner-approved 2026-12-15): a day where ctrl and Glimpse disagree resolves to ctrl', () => {
    const ds = { glimpseRows: [{ loc: '1', date: new Date('2026-12-02T00:00:00'), laborPct: 0.30 }], ctrlRows: [{ loc: '1', date: new Date('2026-12-02T00:00:00'), laborPct: 0.21 }] };
    expect(metricDaily(ds, '1', new Date('2026-12-02T00:00:00'), 'laborPct')).toBe(0.21);
  });
  it('a real $ numerator still wins its own day (Nov 1-16 are exact qsr_labor_summary dollars)', () => {
    const ds = buildDs();
    const sr = metricSumRatio(ds, ['3708'], { s: '2026-11-01', e: '2026-11-02' }, 'laborPct');
    const L = FIX.labor.locs['3708'];
    expect(sr.numSum).toBeCloseTo(Number(L.crew[0]) + Number(L.crew[1]), 2);
  });
});

describe('FOB % (Operations Report: Nov 3.988% all 28 stores / 3.980% the 27 on fob_rows; Dec 1-14 3.713%)', () => {
  it('Nov uses the full-month snapshot, not the 11-16/17 half-month (3.87% on screen)', () => {
    const nov = row(computeScopeSummary(buildDs(), [], ALL_LOCS, periodsAt), 'm-2026-11').fobPct;
    expect(nov).toBeGreaterThan(0.0390);
    expect(nov).toBeLessThan(0.0400);
  });
  it('Dec 1-14 has a value (was blank): Contributors dollars over Σ product sales 12-01..12-14', () => {
    const dec = row(computeScopeSummary(buildDs(), [], ALL_LOCS, periodsAt), 'mtd').fobPct;
    expect(dec).not.toBeNull();
    expect(Math.abs(dec - 0.0362)).toBeLessThan(0.0010);
  });
  it('freshest as-of wins: the 11-17 qsr_fob snapshot loses to the 11-30 fob_rows / Contributors rows, per store', () => {
    const snap = fobSnapshotPeriod(buildDs(), ['3708'], { s: '2026-11-01', e: '2026-11-30' });
    expect(snap.kinds.qsr_fob || 0).toBe(0);
    expect(snap.den).toBeGreaterThan(300000);         // full month (~$336K), not the ~$170K half
  });
  it('dollar-weighted across stores, never an average of store percentages', () => {
    const ds = buildDs();
    const a = fobSnapshotPeriod(ds, ['3708'], { s: '2026-11-01', e: '2026-11-30' });
    const b = fobSnapshotPeriod(ds, ['5985'], { s: '2026-11-01', e: '2026-11-30' });
    const both = fobSnapshotPeriod(ds, ['3708', '5985'], { s: '2026-11-01', e: '2026-11-30' });
    expect(both.value).toBeCloseTo((a.num + b.num) / (a.den + b.den), 10);
  });
  it('a mis-dated mid-month fob_rows row (dated 11-01, $5.08M = half a month) cannot masquerade as the month', () => {
    const ds = buildDs({ withContrib: false });
    ds.qsrFobRows = [];                               // only fob_rows left
    ds.fobRows = FIX.fob.fob_rows.filter(r => r[1] === '2026-11-01').map(([loc, date, sales, fobPct]) => ({ loc, date: new Date(date + 'T00:00:00'), sales, fobPct, updatedAt: '2026-11-17T19:49:03Z' })); // live Nov 1 rows were saved Nov 17
    expect(fobSnapshotPeriod(ds, ALL_LOCS, { s: '2026-11-01', e: '2026-11-30' })).toBeNull();
  });
  it('if the freshest snapshot fails the 10% base check, the next-freshest VALID one is used (not the chain)', () => {
    const mk = d => new Date(d + 'T00:00:00');
    const sales = []; for (let d = 1; d <= 30; d++) sales.push({ loc: '1', date: mk('2026-11-' + String(d).padStart(2, '0')), sales: 1000 });
    const ds = {
      qsrActSummaryRows: sales,
      fobRows: [
        { loc: '1', date: mk('2026-11-30'), sales: 30000, fobPct: 0.04 },   // good, 4.00%
        { loc: '1', date: mk('2026-11-29'), sales: 90000, fobPct: 0.09 },   // freshest... but 3x the base -> invalid
      ].sort((a, b) => b.date - a.date),
    };
    // make the 11-30 row the OLDER one by dating the bad row later
    ds.fobRows = [{ loc: '1', date: mk('2026-11-30'), sales: 90000, fobPct: 0.09 }, { loc: '1', date: mk('2026-11-29'), sales: 29000, fobPct: 0.04 }];
    const snap = fobSnapshotPeriod(ds, ['1'], { s: '2026-11-01', e: '2026-11-30' });
    expect(snap.kinds.fob_rows).toBe(1);
    expect(snap.value).toBeCloseTo(0.04, 6);
  });
  it('a range that does not start on the 1st is not a month-to-date snapshot -> falls back to the chain (null here)', () => {
    expect(fobSnapshotPeriod(buildDs(), ['3708'], { s: '2026-11-08', e: '2026-11-30' })).toBeNull();
  });
});
