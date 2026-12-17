// @vitest-environment happy-dom
// @ts-nocheck
// Scoring rulebook (card req-1797474900005). All cutoff values below are SYNTHETIC test numbers, not the
// owner's workbook values.
import { describe, it, expect } from 'vitest';
import { scoreColor, worstColor, normalizeCutoff, cutoffMapFromRows, rollupValue, rollupBasis, RULEBOOK_STARTING_BANDS, directionFor } from '../engine/scoring-rulebook.js';
import * as XLSX from 'xlsx';
import { ensureParsersXLSXReady } from '../parsers/index.js';
import { parseScoringCutoffs } from '../lib/scoring-cutoffs-db.js';
import { parseScoringCutoffsRows, metricIdForLabel } from '../parsers/scoring-cutoffs.js';

describe('scoreColor -- green at target or better, yellow within cutoff, red beyond', () => {
  it('lower-is-better (labor): green at target and below', () => {
    expect(scoreColor({ metric: 'labor', actual: 0.22, target: 0.22 })).toBe('green');
    expect(scoreColor({ metric: 'labor', actual: 0.18, target: 0.22 })).toBe('green');
  });
  it('higher-is-better (TPPH): a miss is BELOW target', () => {
    const cutoffs = { tpph: 0.3 };
    expect(scoreColor({ metric: 'tpph', actual: 5.3, target: 5.0, cutoffs })).toBe('green');
    expect(scoreColor({ metric: 'tpph', actual: 4.8, target: 5.0, cutoffs })).toBe('yellow');
    expect(scoreColor({ metric: 'tpph', actual: 4.6, target: 5.0, cutoffs })).toBe('red');
  });
  it('yellow includes exactly the cutoff, red starts just past it (float safe)', () => {
    const cutoffs = { labor: 0.01 };
    expect(scoreColor({ metric: 'labor', actual: 0.23, target: 0.22, cutoffs })).toBe('yellow');
    expect(scoreColor({ metric: 'labor', actual: 0.2301, target: 0.22, cutoffs })).toBe('red');
  });
  it('a BLANK cutoff (null) gives no yellow: any miss is red', () => {
    expect(scoreColor({ metric: 'labor', actual: 0.2201, target: 0.22, cutoffs: { labor: null } })).toBe('red');
    expect(scoreColor({ metric: 'labor', actual: 0.22, target: 0.22, cutoffs: { labor: null } })).toBe('green');
  });
  it('a blank cutoff beats the starting band: the band never applies to a metric the upload lists', () => {
    // labor has a 0.5-point starting band; the upload lists labor with a blank cell -> no yellow
    expect(scoreColor({ metric: 'labor', actual: 0.2225, target: 0.22 })).toBe('yellow');
    expect(scoreColor({ metric: 'labor', actual: 0.2225, target: 0.22, cutoffs: { labor: null } })).toBe('red');
  });
  it('no cutoffs stored at all (undefined / {}) still works', () => {
    expect(scoreColor({ metric: 'oepe', actual: 165, target: 160 })).toBe('yellow'); // starting band 10 s
    expect(scoreColor({ metric: 'oepe', actual: 175, target: 160 })).toBe('red');
    expect(scoreColor({ metric: 'oepe', actual: 165, target: 160, cutoffs: {} })).toBe('yellow');
  });
  it('a metric with no band and no cutoff is green or red only (park, KVS, R2P)', () => {
    expect(scoreColor({ metric: 'park', actual: 0.101, target: 0.1 })).toBe('red');
    expect(scoreColor({ metric: 'r2p', actual: 90, target: 90 })).toBe('green');
  });
  it('relative bands scale with the target (sales 3%)', () => {
    expect(scoreColor({ metric: 'sales', actual: 97500, target: 100000 })).toBe('yellow');
    expect(scoreColor({ metric: 'sales', actual: 96900, target: 100000 })).toBe('red');
    expect(scoreColor({ metric: 'sales', actual: 103000, target: 100000 })).toBe('green');
  });
  it('Ops Supplies cutoff is percent OVER target dollars (relative)', () => {
    const cutoffs = { opsupply: normalizeCutoff('opsupply', 5) }; // 5 percent
    expect(scoreColor({ metric: 'opsupply', actual: 1040, target: 1000, cutoffs })).toBe('yellow');
    expect(scoreColor({ metric: 'opsupply', actual: 1060, target: 1000, cutoffs })).toBe('red');
  });
  it('missing numbers or an unknown direction grade nothing', () => {
    expect(scoreColor({ metric: 'labor', actual: null, target: 0.22 })).toBeNull();
    expect(scoreColor({ metric: 'labor', actual: 0.2, target: undefined })).toBeNull();
    expect(scoreColor({ metric: 'mystery', actual: 1, target: 2 })).toBeNull();
    expect(scoreColor({ metric: 'mystery', actual: 3, target: 2, direction: 'lower' })).toBe('red');
  });
  it('explicit bands override the starting values, and the starting values are the D5 numbers', () => {
    expect(RULEBOOK_STARTING_BANDS.oepe.v).toBe(10);
    expect(RULEBOOK_STARTING_BANDS.labor.v).toBe(0.005);
    expect(RULEBOOK_STARTING_BANDS.fob.v).toBe(0.0025);
    expect(RULEBOOK_STARTING_BANDS.sales.v).toBe(0.03);
    expect(RULEBOOK_STARTING_BANDS.osat.v).toBe(0.02);
    expect(Object.isFrozen(RULEBOOK_STARTING_BANDS)).toBe(true);
    expect(scoreColor({ metric: 'oepe', actual: 172, target: 160, bands: { oepe: { kind: 'abs', v: 15 } } })).toBe('yellow');
  });
  it('OSAT is higher-is-better with the 2 point band', () => {
    expect(directionFor('osat')).toBe('higher');
    expect(scoreColor({ metric: 'osat', actual: 0.885, target: 0.9 })).toBe('yellow');
    expect(scoreColor({ metric: 'osat', actual: 0.87, target: 0.9 })).toBe('red');
  });
  it('worstColor ignores nulls', () => {
    expect(worstColor(['green', null, 'yellow'])).toBe('yellow');
    expect(worstColor(['green', 'red', 'yellow'])).toBe('red');
    expect(worstColor([null])).toBeNull();
  });
});

describe('cutoff units and stored rows', () => {
  it('percent metrics: workbook points -> fraction; TPPH stays a number; blank stays null', () => {
    expect(normalizeCutoff('labor', 0.5)).toBeCloseTo(0.005, 12);
    expect(normalizeCutoff('tpph', 0.3)).toBe(0.3);
    expect(normalizeCutoff('labor', null)).toBeNull();
    expect(normalizeCutoff('labor', '')).toBeNull();
  });
  it('cutoffMapFromRows takes the newest stored month only and keeps blanks as null', () => {
    const rows = [
      { metric: 'labor', year: 2026, month: 12, yellow_up_to: 9 },
      { metric: 'labor', year: 2027, month: 1, yellow_up_to: 0.5 },
      { metric: 'tpph', year: 2027, month: 1, yellow_up_to: null },
    ];
    const m = cutoffMapFromRows(rows);
    expect(m.labor).toBeCloseTo(0.005, 12);
    expect(m).toHaveProperty('tpph', null);
    expect(cutoffMapFromRows([])).toEqual({});
  });
});

describe('rollupValue -- weighted like the workbooks', () => {
  const rows = [
    { value: 100, sales: 1000, guests: 100, comp: true },
    { value: 200, sales: 3000, guests: 300, comp: false },
  ];
  it('bases', () => {
    expect(rollupBasis('oepe')).toBe('guests');
    expect(rollupBasis('osat')).toBe('guests');
    expect(rollupBasis('labor')).toBe('sales');
    expect(rollupBasis('sales')).toBe('sum');
    expect(rollupBasis('gc')).toBe('sum');
  });
  it('speed by guest count, percents by sales, counts and sales summed', () => {
    expect(rollupValue('oepe', rows)).toBeCloseTo((100 * 100 + 200 * 300) / 400, 9);
    expect(rollupValue('labor', rows)).toBeCloseTo((100 * 1000 + 200 * 3000) / 4000, 9);
    expect(rollupValue('sales', rows)).toBe(300);
  });
  it('comp roll-ups use comp stores only', () => {
    expect(rollupValue('oepe', rows, { compOnly: true })).toBe(100);
    expect(rollupValue('sales', rows, { compOnly: true })).toBe(100);
  });
  it('never falls back to a plain mean of percents when no weight exists', () => {
    expect(rollupValue('labor', [{ value: 0.2 }, { value: 0.3 }])).toBeNull();
    expect(rollupValue('labor', [])).toBeNull();
  });
});

describe('Settings-tab reader (synthetic sheet)', () => {
  const aoa = [
    ['Monthly Settings'],
    ['Metric', 'Target basis', 'Yellow up to'],
    ['Combined Labor %', 'pct', 0.5],
    ['Crew Labor %', 'pct', null],
    ['TPPH', 'number', 0.3],
    ['Food Over Base %', 'pct', '0.25%'],
    ['Ops Supplies', 'pct of $', 4],
    ['Something New', 'x', 7],
    [null, null, null],
  ];
  const r = parseScoringCutoffsRows(aoa);
  it('finds the header and maps labels to metric ids', () => {
    expect(r.found).toBe(true);
    expect(r.byMetric.labor).toBe(0.5);
    expect(r.byMetric.tpph).toBe(0.3);
    expect(r.byMetric.fob).toBe(0.25);
    expect(r.byMetric.opsupply).toBe(4);
  });
  it('keeps a blank cell as null, never 0 and never dropped', () => {
    expect(r.byMetric).toHaveProperty('crewlbr', null);
  });
  it('keeps an unmapped label rather than losing it', () => {
    expect(r.unmatched).toEqual(['Something New']);
    expect(r.byMetric['label:something-new']).toBe(7);
  });
  it('no Yellow up to header -> found:false', () => {
    expect(parseScoringCutoffsRows([['a', 'b'], [1, 2]]).found).toBe(false);
    expect(parseScoringCutoffsRows(null).found).toBe(false);
  });
  it('end to end: parsed blanks give no yellow, parsed values give yellow (mechanism proof on synthetic data)', () => {
    const cutoffs = {};
    for (const id of Object.keys(r.byMetric)) cutoffs[id] = normalizeCutoff(id, r.byMetric[id]);
    expect(scoreColor({ metric: 'crewlbr', actual: 0.2301, target: 0.23, cutoffs })).toBe('red');   // blank -> no yellow
    expect(scoreColor({ metric: 'labor', actual: 0.2349, target: 0.23, cutoffs })).toBe('yellow'); // 0.5 point
    expect(scoreColor({ metric: 'labor', actual: 0.2351, target: 0.23, cutoffs })).toBe('red');
  });
  it('label mapping order: crew before combined, total food before base food', () => {
    expect(metricIdForLabel('Crew Labor %')).toBe('crewlbr');
    expect(metricIdForLabel('Transactions per Labor Hour')).toBe('tpph');
    expect(metricIdForLabel('Total Food Cost %')).toBe('fobTot');
    expect(metricIdForLabel('Base Food %')).toBe('baseFd');
    expect(metricIdForLabel('KVS Healthy Usage')).toBe('kvsu');
    expect(metricIdForLabel('KVS Times Per GC')).toBe('kvst');
  });
});

describe('Settings tab as the real workbook stores it (percent-formatted cells, instructions below the table)', () => {
  it('reads a percent-formatted cell as points, a plain number as written, and stops at the first blank row', async () => {
    await ensureParsersXLSXReady();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Settings: yellow to red cutoffs'],
      [null],
      ['Metric (as shown on the sheets)', 'Better when', 'Yellow up to', 'Measured as'],
      ['Actual Labor %', 'Lower', 0.004, 'points'],
      ['TPPH', 'Higher', 0.3, 'number'],
      ['Unexplained %', 'Lower', 0.0007, 'points'],
      ['Ops Supplies', 'Lower', 0.04, 'percent over target dollars'],
      [null],
      ['How to weight the TPPH roll-ups later'],
      ['1. On the FOB sheet, columns AE and AF are empty.'],
    ]);
    for (const a of ['C4', 'C6', 'C7']) { ws[a].z = '0.00%'; ws[a].w = XLSX.SSF.format('0.00%', ws[a].v); }
    ws.C5.w = '0.30';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Settings');
    const r = parseScoringCutoffs(wb);
    expect(r.found).toBe(true);
    expect(r.byMetric.labor).toBeCloseTo(0.4, 9);      // 0.40% -> 0.4 points, not 0.004
    expect(r.byMetric.tpph).toBe(0.3);
    expect(r.byMetric.unex).toBeCloseTo(0.07, 9);
    expect(r.byMetric.opsupply).toBeCloseTo(4, 9);
    expect(Object.keys(r.byMetric).sort()).toEqual(['labor', 'opsupply', 'tpph', 'unex']); // instructions are not metrics
    expect(r.unmatched).toEqual([]);
    expect(normalizeCutoff('labor', r.byMetric.labor)).toBeCloseTo(0.004, 9);
    expect(normalizeCutoff('unex', r.byMetric.unex)).toBeCloseTo(0.0007, 9);
    expect(normalizeCutoff('opsupply', r.byMetric.opsupply)).toBeCloseTo(0.04, 9);
    expect(scoreColor({ metric: 'labor', actual: 0.2339, target: 0.23, cutoffs: { labor: normalizeCutoff('labor', r.byMetric.labor) } })).toBe('yellow');
    expect(scoreColor({ metric: 'labor', actual: 0.2341, target: 0.23, cutoffs: { labor: normalizeCutoff('labor', r.byMetric.labor) } })).toBe('red');
  });
});

describe('parseScoringCutoffs on a real workbook object', () => {
  it('reads the Settings sheet; a workbook without one reports found:false', async () => {
    await ensureParsersXLSXReady();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Restaurant', 'Base Food %'], ['3708', '21%']]), 'Table 1 (2)');
    expect(parseScoringCutoffs(wb).found).toBe(false);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Metric', 'Yellow up to'], ['TPPH', 0.2], ['Labor', null]]), 'Settings');
    const r = parseScoringCutoffs(wb);
    expect(r.found).toBe(true);
    expect(r.byMetric.tpph).toBe(0.2);
    expect(r.byMetric).toHaveProperty('labor', null);
  });
});
