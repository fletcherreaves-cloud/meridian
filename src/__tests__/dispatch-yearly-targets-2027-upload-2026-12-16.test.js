// @vitest-environment happy-dom
// Cards req-1797474900001 + req-1797474900007 (2026-12-16): the 2027 yearly targets workbook, its
// preview-before-save, and the monthly reader / re-upload fixes.
//
// The workbook below is SYNTHETIC: the same header rows as the real "Table 1" sheet (group titles /
// metric names / sub-columns / second names row) with made-up values. No value from the real file is
// used anywhere in the repo.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { ensureParsersXLSXReady, parseYearlyTargets, parseYearlyTargetsDetailed, parseMonthlyTargets } from '../parsers/index.js';

let _upserts = [];
vi.stubEnv?.('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv?.('VITE_SUPABASE_ANON_KEY', 'fake-key');
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => ({ upsert: (rows) => { _upserts.push({ table, rows }); return Promise.resolve({ error: null }); } }),
  }),
}));

const { mergeDS, buildDS } = await import('../engine/pipeline.js');
const { takeStagedTargetsUpload, takeAllStagedTargetsUploads, clearStagedTargetsUploads, stageTargetsUpload, buildYearlyPreview, diffMonthly, planMonthlyWrites, diffYearly, planYearlyWrites } = await import('../engine/targets-upload-preview.js');
const { saveMonthlyTargetsPlanned, saveYearlyTargets } = await import('../lib/supabase.js');
await ensureParsersXLSXReady();

beforeEach(() => { _upserts = []; clearStagedTargetsUploads(); });

// ── synthetic 2027-layout workbook ────────────────────────────────────────────────────────────────
// spec: [group, r3, sub, r7, { loc: value }]; columns are laid out left to right after col 7.
const STORES = ['3708', '5183', '18213', '43380'];
const SPEC = [
  ['2027 OEPE W/O Park (Peak Periods)', 'OEPE W/O Parked - 7am – 9am', '2026 Target', 'OEPE W/O Parked - 7am – 9am', { 3708: 901, 5183: 902, 18213: 903, 43380: 904 }],
  [null, 'OEPE W/O Parked - 7am – 9am', '2027 Target', 'OEPE w/o Park: 7am-9am', { 3708: 111, 5183: 112, 18213: 113, 43380: 114 }],
  [null, 'OEPE W/O Parked -- 11am – 2pm', '2027 Target', 'OEPE w/o Park: 11am-2pm', { 3708: 121, 5183: 122, 18213: 123, 43380: 124 }],
  [null, 'OEPE W/O Parked - 5pm – 7pm', '2027 Target', 'OEPE w/o Park: 5pm-7pm', { 3708: 131, 5183: 132, 18213: 133, 43380: 134 }],
  ['2027 OEPE W/O Park - \nCombination of Peaks (7a-9a / 11a-2p / 5p-7p)', 'OEPE W/O Parked', '2026 Target', 'OEPE W/O Parked', { 3708: 801 }],
  [null, 'OEPE W/O Parked', '2027 Target', 'OEPE W/O Parked', { 3708: 141, 5183: 142, 18213: 143, 43380: 144 }],
  [null, 'DT Parked %', '2027 Target', 'DT Parked %', { 3708: 0.17, 5183: 0.13, 18213: 0.12, 43380: 0.11 }],
  [null, 'R2P', '2027 Target', 'R2P', { 3708: 151, 5183: 152, 18213: 153, 43380: 154 }],
  ['2027 OEPE W/O Park - Total Day', 'OEPE W/O Parked', '2027 Target', 'OEPE W/O Parked', { 3708: 161.55, 5183: 162, 18213: 163, 43380: 164 }],
  [null, 'R2P', '2027 Target', 'R2P', { 3708: 171, 5183: 172, 18213: 173, 43380: 174 }],
  ['2027 Customer Satisfaction Targets', 'Overall Satisfaction', '2027 Target', 'Overall Satisfaction', { 3708: '82%*', 5183: 0.83, 18213: 0.84, 43380: 0.85 }],
  [null, 'Overall Satisfaction B2B', '2027 Target', 'Overall Satisfaction B2B', { 3708: 0.05, 5183: 0.025, 18213: 0.04, 43380: 0.04 }],
  ['2027 Digital Execution Targets', 'McDelivery GC/R/D', '2027 Target', 'McDelivery GC/R/D', { 3708: 71, 5183: 72, 18213: 73 }],
  [null, 'McDelivery Wait Time', '2027 Target', 'McDelivery Wait Time', { 3708: '< ', 5183: '< ', 18213: '< ' }],
  [null, null, null, null, { 3708: 0.0020833333333, 5183: 0.0023148148148, 18213: 0.0020833333333 }], // the duration, one column right, no header
  [null, 'McDelivery Star Rating', '2027 Target', 'McDelivery Star Rating', { 3708: '>4.5', 5183: '>4.5', 18213: '>4.5' }],
  ['2027 People Targets', 'YTD Crew Turnover', '2027 Target', 'YTD Crew Turnover', { 3708: 2.63, 5183: 1.5, 18213: 0.9, 43380: 1.6 }],
  ['2027 Labor & Food Over Base Targets', 'TPPH', '2027 Target', 'TPPH', { 3708: 5.55, 5183: 5.4, 18213: 5.5, 43380: 5.65 }],
  [null, null, '2027 Target', 'Labor', { 3708: 0.231, 5183: 0.2, 18213: 0.226, 43380: 0.211 }],
  [null, 'Labor', '2027 Target', 'Bonus Labor', { 3708: 0.2155, 5183: 0.205, 18213: 0.2215, 43380: 0.2065 }],
  [null, null, '2027 Target', 'FOB', { 3708: 0.044, 5183: 0.0435, 18213: 0.047, 43380: 0.0405 }],
  [null, 'FOB', '2027 Target', 'Bonus FOB', { 3708: 0.0415, 5183: 0.0405, 18213: 0.0445, 43380: 0.0375 }],
  [null, null, null, 'Bonus OEPE w/o Park - Open - 11pm', { 3708: 149, 5183: 149, 18213: 149, 43380: 149 }],
];

function buildWorkbook({ extraRows = [], mutate } = {}) {
  const WIDTH = 8 + SPEC.length;
  const mk = () => Array(WIDTH).fill(null);
  const aoa = Array.from({ length: 7 }, mk);
  aoa[1][7] = 'x';
  aoa[3][0] = 'Index'; aoa[3][5] = 'Location Number'; aoa[3][7] = 'Restaurant';
  aoa[6][0] = 'Index'; aoa[6][5] = 'Location Number'; aoa[6][7] = 'Restaurant';
  aoa.push(mk()); aoa[7][7] = 'Org. Target -->'; // org target row (not a store)
  let group = null;
  SPEC.forEach(([g, r3, sub, r7], k) => {
    const c = 8 + k;
    if (g) { aoa[1][c] = g; group = g; }
    aoa[2][c] = r3; aoa[3][c] = sub; aoa[6][c] = r7;
  });
  for (const loc of STORES) {
    const row = mk(); row[5] = Number(loc); row[6] = 'Name ' + loc; row[7] = Number(loc);
    SPEC.forEach((s, k) => { if (s[4][loc] !== undefined) row[8 + k] = s[4][loc]; });
    aoa.push(row);
  }
  // roll-up rows below the stores: text in the Location Number column
  for (const label of ['MCDOK (OK)', 'Emerald Arches (FL)', 'Ryan Thorley', 'Some Patch']) {
    const row = mk(); row[1] = label; row[5] = label; row[6] = 'Organization'; row[8 + 1] = 777;
    aoa.push(row);
  }
  aoa.push(...extraRows);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // turnover is a percentage-formatted cell holding a value above 1.5 (264% style): must not be /100'd
  const turnCol = 8 + SPEC.findIndex((s) => s[3] === 'YTD Crew Turnover');
  for (let r = 8; r < 8 + STORES.length; r++) { const a = XLSX.utils.encode_cell({ r: r, c: turnCol }); if (ws[a]) ws[a].z = '0%'; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Table 1');
  if (mutate) mutate(wb);
  return wb;
}

describe('parseYearlyTargets — 2027 layout read by header text', () => {
  const wb = buildWorkbook();
  const y = parseYearlyTargets(wb);
  const d = parseYearlyTargetsDetailed(wb);

  it('takes the year from the file\'s own "<year> Target" headers', () => { expect(d.year).toBe(2027); });

  it('loads store rows only: no roll-up row, and closed store 18213 is left out', () => {
    expect(Object.keys(y).sort()).toEqual(['3708', '43380', '5183']);
    expect(d.excluded).toEqual(['18213']);
  });

  it('reads the 2027 sub-column, never the first of the three', () => {
    expect(y['3708'].tOepePk1).toBe(111); // not the 2026 value 901
    expect(y['3708'].tOepe).toBe(141);    // not the 2026 value 801
  });

  it('per-peak, 3-peaks and total-day OEPE/R2P are separate fields', () => {
    expect(y['3708']).toEqual(expect.objectContaining({ tOepePk1: 111, tOepePk2: 121, tOepePk3: 131, tOepe: 141, tOepeDay: 161.55, tR2p: 151, tR2pDay: 171, tPark: 0.17 }));
  });

  it('bonus labor, bonus FOB and bonus OEPE open-11pm go to their own fields, apart from labor/FOB', () => {
    expect(y['3708']).toEqual(expect.objectContaining({ tLabor: 0.231, tBonusLabor: 0.2155, tFOBTarget: 0.044, tBonusFOB: 0.0415, tBonusOepe: 149 }));
  });

  it('a value typed with a note mark ("82%*") reads as the percent, 0.82, with no flag of any kind', () => {
    expect(y['3708'].tOsat).toBeCloseTo(0.82, 10);
    expect(Object.keys(y['3708']).some((k) => /flag/i.test(k))).toBe(false);
    expect(JSON.stringify(d.skipped)).not.toMatch(/82/);
  });

  it('McDelivery wait comes from its own duration column (the target cell is just "<"), stars lose the ">"', () => {
    expect(y['3708'].tMcdWait).toBe(180);
    expect(y['5183'].tMcdWait).toBe(200);
    expect(y['3708'].tMcdStars).toBe(4.5);
  });

  it('a percentage-formatted cell above 150% (turnover) is kept as typed, not divided by 100', () => {
    expect(y['3708'].tToCrewYTD).toBeCloseTo(2.63, 10);
  });

  it('the skipped list names every blank cell by store and metric, and nothing else', () => {
    expect(d.skipped.map((s) => s.loc + ':' + s.label + ':' + s.reason)).toEqual([
      '43380:McDelivery GC/R/D:blank', '43380:McDelivery Wait Time (sec):blank', '43380:McDelivery Star Rating:blank',
    ]);
  });
});

describe('upload is staged for a preview; nothing saves until approved', () => {
  it('mergeDS stages a yearly preview (year from the file, not the filename) and writes nothing to Supabase', async () => {
    mergeDS(buildDS([]), buildWorkbook(), 'targets', 'Restaurant_Targets.xlsx', { canEditTargets: true });
    await Promise.resolve(); await Promise.resolve();
    expect(_upserts).toEqual([]);
    const staged = takeStagedTargetsUpload();
    expect(staged.kind).toBe('yearly');
    expect(staged.year).toBe(2027);
    expect(staged.rows.map((r) => r.loc)).toEqual(['3708', '5183', '43380']);
    expect(staged.skipped).toHaveLength(3);
    expect(staged.columns.map((c) => c.field)).toEqual(expect.arrayContaining(['tBonusLabor', 'tBonusFOB', 'tBonusOepe', 'tOepePk1', 'tOepeDay']));
  });

  it('buildYearlyPreview lists a store x metric matrix', () => {
    const p = buildYearlyPreview({ year: 2027, targets: parseYearlyTargets(buildWorkbook()), detail: parseYearlyTargets(buildWorkbook())._meta });
    expect(p.rows[0].values.tBonusOepe).toBe(149);
  });
});

describe('monthly reader skips address rows', () => {
  const aoa = [
    ['Restaurant', 'Base Food %', 'Crew Labor %'],
    ['3708 - ARDMORE-BROADWAY', '21.0%', '23.0%'],
    ['5183', '20.0%', '22.0%'],
    ['1291 N Main St', '', ''],
    ['2010 W Broadway Ave', '19.0%', '21.0%'],
    ['16392 Hwy 70', '', ''],
  ];
  it('keeps "3708 - NAME" and a bare "5183", drops street addresses', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    expect(Object.keys(parseMonthlyTargets(wb)).sort()).toEqual(['3708', '5183']);
  });
});

describe('monthly re-upload keeps applied values unless the preview replaces them', () => {
  const upload = { 3708: { tProdSales: 1000, tCrewLabor: 0.23 }, 5183: { tProdSales: 2000 } };
  const matching = { 3708: { source: 'upload', cols: { sales_proj: 1000, crew_labor_pct: 0.23 } }, 5183: { source: 'upload', cols: { sales_proj: 2000 } } };

  it('an unchanged re-upload changes nothing: no writes, and no request is sent', async () => {
    const diff = diffMonthly(upload, matching);
    expect(diff.changes).toEqual([]);
    expect(diff.unchanged).toBe(3);
    const plan = planMonthlyWrites(diff, false);
    expect(plan).toEqual([]);
    await saveMonthlyTargetsPlanned(plan, 2026, 12);
    expect(_upserts).toEqual([]);
  });

  it('a cell Smart Targets applied is listed, kept by default, and replaced only when approved', async () => {
    const existing = { ...matching, 3708: { source: 'smart_targets', cols: { sales_proj: 999, crew_labor_pct: 0.23 } } };
    const diff = diffMonthly(upload, existing);
    expect(diff.smartReplacements).toEqual([expect.objectContaining({ loc: '3708', col: 'sales_proj', from: 999, to: 1000 })]);
    expect(planMonthlyWrites(diff, false)).toEqual([]); // kept
    const plan = planMonthlyWrites(diff, true);
    expect(plan).toEqual([{ loc: '3708', cols: { sales_proj: 1000 }, replacesSmart: true }]);
    await saveMonthlyTargetsPlanned(plan, 2026, 12);
    expect(_upserts).toHaveLength(1);
    const row = _upserts[0].rows[0];
    expect(row.sales_proj).toBe(1000);
    expect('crew_labor_pct' in row).toBe(false); // untouched column is never sent (so never nulled)
    expect(row.source).toBe('upload');
  });

  it('a changed value on an ordinary upload row is written as a partial row', async () => {
    const diff = diffMonthly({ 3708: { tProdSales: 1500 } }, matching);
    const plan = planMonthlyWrites(diff, false);
    await saveMonthlyTargetsPlanned(plan, 2026, 12);
    expect(Object.keys(_upserts[0].rows[0]).sort()).toEqual(['data_source', 'loc', 'month', 'sales_proj', 'updated_at', 'year']);
  });
});

describe('yearly re-upload never clears a saved value silently', () => {
  const targets = { 3708: { tTpph: 5.6, tLabor: 0.231 }, 5183: { tTpph: 5.4 } };
  const skipped = [{ loc: '3708', field: 'tBonusLabor', label: 'Bonus Labor', reason: 'blank' }, { loc: '5183', field: 'tBonusLabor', label: 'Bonus Labor', reason: 'blank' }];
  const existing = { 3708: { tTpph: 5.6, tLabor: 0.2, tBonusLabor: 0.21, tBonusOepe: 145 }, 5183: { tTpph: 5.4 } };

  it('lists a blank-in-file cell that has a saved value as "will clear"; only that one, and it is not written by default', () => {
    const diff = diffYearly(targets, skipped, existing);
    expect(diff.clears).toEqual([expect.objectContaining({ loc: '3708', field: 'tBonusLabor', from: 0.21 })]);
    expect(diff.changes).toEqual([expect.objectContaining({ loc: '3708', field: 'tLabor', from: 0.2, to: 0.231 })]);
    expect(diff.unchanged).toBe(2);
    expect(planYearlyWrites(diff, false)).toEqual({ 3708: { tLabor: 0.231 } });
    expect(planYearlyWrites(diff, true)).toEqual({ 3708: { tLabor: 0.231, tBonusLabor: null } });
  });

  it('an unchanged re-upload plans nothing, so nothing is sent', async () => {
    const plan = planYearlyWrites(diffYearly({ 3708: { tTpph: 5.6 } }, [], { 3708: { tTpph: 5.6 } }), false);
    expect(plan).toEqual({});
    await saveYearlyTargets(plan, 2027);
    expect(_upserts).toEqual([]);
  });

  it('saveYearlyTargets writes only the columns it was given: the bonus/peak columns are not in the row', async () => {
    await saveYearlyTargets({ 3708: { tLabor: 0.231 } }, 2027);
    const row = _upserts[0].rows[0];
    expect(row.labor_pct).toBe(0.231);
    expect(Object.keys(row).sort()).toEqual(['labor_pct', 'loc', 'source', 'updated_at', 'year']);
  });

  it('an approved clear is an explicit null on just that column', async () => {
    await saveYearlyTargets({ 3708: { tBonusLabor: null } }, 2027);
    const row = _upserts[0].rows[0];
    expect(row.bonus_labor_pct).toBeNull();
    expect('labor_pct' in row).toBe(false);
  });
});

describe('staging is a queue, cleared per batch', () => {
  it('two targets files in one batch both reach a preview, in order', () => {
    const ds = buildDS([]);
    mergeDS(ds, buildWorkbook(), 'targets', 'a.xlsx', { canEditTargets: true });
    mergeDS(ds, buildWorkbook(), 'targets', 'b.xlsx', { canEditTargets: true });
    const all = takeAllStagedTargetsUploads();
    expect(all.map((x) => x.kind)).toEqual(['yearly', 'yearly']);
    expect(takeAllStagedTargetsUploads()).toEqual([]);
  });

  it('a file from someone not in charge of targets is refused before anything is staged (official-targets gate)', () => {
    takeAllStagedTargetsUploads();
    const ds = mergeDS(buildDS([]), buildWorkbook(), 'targets', 'c.xlsx');
    expect(ds._targetsUploadRefused).toEqual({ type: 'targets', filename: 'c.xlsx' });
    expect(takeAllStagedTargetsUploads()).toEqual([]);
    expect(_upserts).toEqual([]);
  });

  it('clearStagedTargetsUploads drops a stale entry so it cannot surface on a later upload', () => {
    stageTargetsUpload({ kind: 'yearly', year: 2020 });
    clearStagedTargetsUploads();
    expect(takeStagedTargetsUpload()).toBeNull();
  });
});

describe('a file with more than one target year does not guess silently', () => {
  const aoa = [
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, 'OEPE'],
    ['Index', null, null, null, null, 'Location Number', null, '2026 Target', '2026 Target', '2026 Target', '2027 Target'],
    [1, null, null, null, null, 3708, null, 1, 2, 3, 4],
  ];
  it('picks the year with the most Target columns and reports the other as a warning', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Table 1');
    const d = parseYearlyTargetsDetailed(wb);
    expect(d.year).toBe(2026);
    expect(d.yearWarnings).toHaveLength(1);
    expect(d.yearWarnings[0]).toMatch(/2027/);
    expect(buildYearlyPreview({ year: d.year, targets: d.targets, detail: d }).yearWarnings).toEqual(d.yearWarnings);
  });
  it('the normal file (more 2027 than 2026 Target columns) loads 2027 and says the 2026 columns were not read', () => {
    const d = parseYearlyTargetsDetailed(buildWorkbook());
    expect(d.year).toBe(2027);
    expect(d.yearWarnings[0]).toMatch(/2026/);
  });
});
