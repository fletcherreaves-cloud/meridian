// @ts-nocheck
// Owner report (2026-12-15): Trend Explorer's KVS Healthy Usage %/DT Park Rate % for store 6972,
// Nov 2026, read as "0.0%". Measured root cause live (service-role Supabase), not assumed:
//   - ops_rows.kvsu for store 6972, Nov 2026: real values 0.91-1.0 (a genuine 0-1 fraction).
//   - ops_rows.park for the same window: real values 0.08-0.19 (also a 0-1 fraction).
//   - daily_glimpse_daily.parked_pct/kvs_healthy: genuinely null for this window (confirmed
//     NOT a false-zero poisoning -- that bug was already fixed 2026-10-13, dispatch
//     mass-review-notes-70 -- and the AUTO_FIRST_KEY_MAP->metric-source.js auto-first bridge
//     that resolves kvsHealthy/parkPct is already correctly wired, dispatch #229, 2026-09-12).
//   - qsr_service_stats / qsr_daily_activity_rollup: frozen since 2026-11-16/17 (the standing
//     QSRSoft-pull compliance pause CLAUDE.md documents) for this store, so for Nov 2026 the
//     metric-source.js chain correctly falls through all the way to the ops_rows manual tier.
// So extraction was never the bug for this specific case -- the registry's own auto-first
// sourcing already resolves to the real, sane fraction. The bug was display-only: trends.js's
// local fmtValue() rendered every pct-unit metric's raw value with `v.toFixed(1)+'%'`, NO ×100 --
// so a real 0.96 (96%) rendered "1.0%" and a real 0.12 (12%) rendered "0.1%". This file tests the
// fix: the shared fmtMetricValue() formatter signal-registry.js now exports and trends.js now
// calls, which scales a fraction-convention pct metric by ×100 (and leaves an already-scaled one,
// e.g. qaSalesVsLY, alone) before formatting to the owner's requested 2 decimals.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fmtMetricValue, findMetric } from '../engine/signal-registry.js';

describe('fmtMetricValue — pct scale + decimal-place fix (2026-12-15)', () => {
  it('scales a fraction-convention pct metric by x100 (the real store-6972 KVS Healthy case)', () => {
    const meta = findMetric('kvsHealthy');
    expect(meta.pctAlready).not.toBe(true);
    // Real measured ops_rows.kvsu value for store 6972, 2026-11-04.
    expect(fmtMetricValue(meta, 0.9796)).toBe('97.96%');
  });

  it('scales DT Park Rate the same way (the real store-6972 Park case)', () => {
    const meta = findMetric('parkPct');
    // Real measured ops_rows.park value for store 6972, 2026-11-17.
    expect(fmtMetricValue(meta, 0.0784)).toBe('7.84%');
  });

  it('would have shown "0.0%"/"1.0%" under the old, unfixed formatter — regression guard', () => {
    const meta = findMetric('kvsHealthy');
    const oldWrongFormatter = (v) => v.toFixed(1) + '%'; // trends.js's fmtValue(), pre-fix
    expect(oldWrongFormatter(0.9796)).toBe('1.0%'); // what the owner actually saw
    expect(fmtMetricValue(meta, 0.9796)).not.toBe('1.0%');
  });

  it('does NOT re-scale an already-percent metric (qaSalesVsLY)', () => {
    const meta = findMetric('qaSalesVsLY');
    expect(meta.pctAlready).toBe(true);
    // supabase.js's _yoyPct() writes g*100 directly -- e.g. a real +5.3% YoY is stored as 5.3,
    // not 0.053. Multiplying again would show "530.00%".
    expect(fmtMetricValue(meta, 5.3)).toBe('5.30%');
  });

  it('does NOT re-scale the smgVoicePerf family (live-measured already-scaled columns)', () => {
    // Real measured smg_voice_performance row: dt_sat:63, fries_b2b:20 (not 0.63/0.20).
    expect(fmtMetricValue(findMetric('vpDtSat'), 63)).toBe('63.00%');
    expect(fmtMetricValue(findMetric('vpFriesB2B'), 20)).toBe('20.00%');
  });

  it('does NOT re-scale pxMeanStepPct (price-events.js already multiplies by 100)', () => {
    expect(fmtMetricValue(findMetric('pxMeanStepPct'), 4.5)).toBe('4.50%');
  });

  it('formats $ to 2 decimals (owner: "All sales and dollar metrics, list to 2 decimals")', () => {
    expect(fmtMetricValue(findMetric('sales'), 530189.06)).toBe('$530,189.06');
    expect(fmtMetricValue(findMetric('avgCheck'), 7.5)).toBe('$7.50');
  });

  it('formats a generic fallback unit (TPPH) to 2 decimals (owner: "TPPH format to 2 decimals")', () => {
    expect(fmtMetricValue(findMetric('tpph'), 5.349)).toBe('5.35');
  });

  it('leaves sec unchanged at 0 decimals (flagged for the owner, not silently changed)', () => {
    expect(fmtMetricValue(findMetric('oepe'), 142.37)).toBe('142s');
  });

  it('still returns an em dash for null/NaN, same as before', () => {
    expect(fmtMetricValue(findMetric('kvsHealthy'), null)).toBe('—');
    expect(fmtMetricValue(findMetric('kvsHealthy'), NaN)).toBe('—');
  });
});

describe('pctAlready overrides — every value measured live against the real table, not assumed', () => {
  it('marks exactly the 6 confirmed already-percent metrics, and no others among the sampled set', () => {
    const already = ['qaSalesVsLY', 'pxMeanStepPct', 'vpDtSat', 'vpIrSat', 'vpQualityB2B', 'vpFriesB2B', 'vpSnackB2B'];
    for (const key of already) expect(findMetric(key).pctAlready).toBe(true);
    // Sibling "same concept, different source" metrics confirmed live as fraction-convention —
    // must NOT carry the override.
    const fraction = ['slSalesVsLY', 'salesVsLY', 'kvsHealthy', 'parkPct', 'laborPct', 'discPct',
      'promoPct', 'cashOSPct', 'tRedAPct', 'tRedBPct', 'dtMixPct', 'fobPct', 'baseFoodPct',
      'compWaste', 'rawWaste', 'condiment', 'empMeal', 'statVar', 'unexplained', 'oppCostPct',
      'osat5', 'osatTop2', 'osatB2B', 'accuracyB2B'];
    for (const key of fraction) expect(findMetric(key).pctAlready).not.toBe(true);
  });
});

// Source-level guard (same shape as ratchet-intl-hourcycle.test.js) — a behavioral test on
// fmtMetricValue alone cannot catch a REVERT of trends.js's own wiring back to a local,
// unscaled fmtValue(); it would keep passing because it only exercises the fixed function in
// isolation, not the real call path. This asserts trends.js actually imports and calls the
// shared formatter at its three real render sites, and never reintroduces its own
// `toFixed(1) + '%'` percent formatting.
describe('trends.js call-site wiring (would this still pass if reverted?)', () => {
  const src = readFileSync(new URL('../views/trends.js', import.meta.url), 'utf8');

  it('imports fmtMetricValue from signal-registry.js', () => {
    expect(src).toMatch(/import\s*{[^}]*fmtMetricValue[^}]*}\s*from\s*['"]\.\.\/engine\/signal-registry\.js['"]/);
  });

  it('calls fmtMetricValue at least 3 times (big number, table row, day-of-week tooltip)', () => {
    const hits = src.match(/fmtMetricValue\(/g) || [];
    expect(hits.length).toBeGreaterThanOrEqual(3);
  });

  it('never reintroduces a local fmtValue() metric formatter (the actual regression vector)', () => {
    // Deliberately NOT a blanket toFixed(1)+'%' text ban -- the vs-prior-period delta arrow
    // (`Math.abs(delta).toFixed(1) + '% vs prior '`) legitimately keeps 1 decimal: it's a
    // relative swing between two values already on the same scale (fraction or already-percent
    // cancels out in the ratio), never the raw metric value trends.js's old fmtValue() got wrong.
    expect(src).not.toMatch(/function\s+fmtValue\s*\(/);
  });
});
