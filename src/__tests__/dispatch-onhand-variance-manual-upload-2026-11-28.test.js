// @ts-nocheck
// QSRSoft Operator Security Notice compliance pause (2026-11-16, CLAUDE.md) took the automated
// On-Hand and Variance Stat pulls offline (stream-freshness.js's 'onHand'/'variance' entries,
// both paused:true) with no prior manual-upload fallback for either -- the two reports that
// directly answer "how far along is this store's EOM count" and "what's driving the food-cost
// miss." Owner-requested (2026-11-28): a manual-upload fallback for both, same shop checklist
// scoring criteria as the unrelated Food Quality/Hospitality shop-check tools built earlier this
// session are NOT in scope here -- this is the inventory-control data pipeline, not a scoring UI.
//
// Built and verified against the owner's own real exports (store 0005183, 2026-11-28) before
// this test file existed -- these fixtures mirror that real shape exactly (header names, title-
// row format, date strings), not a guessed/simplified version of it.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  parseOnHandData, parseVarianceData, detectOnHandWorkbook, detectVarianceWorkbook,
  ensureInventoryXLSXReady,
} from '../parsers/inventory-parse.js';
import { detectType, ensureParsersXLSXReady } from '../parsers/index.js';
import { mergeManualGapFill } from '../engine/eom-inventory.js';

await ensureInventoryXLSXReady();
await ensureParsersXLSXReady();

function wbFromAOA(aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return wb;
}

const ONHAND_AOA = [
  ['05183_On Hand Inventory_2026-11-28'],
  ['Class: All | In Active Recipe: All'],
  [],
  ['WRIN', 'Description', 'Class', 'Recipe', 'Case', 'Pack', 'Loose', 'Total Units', 'Unit Price', 'On Hand Amt', 'Last Counted', 'Last Submitted'],
  ['00001-705', 'BUN/REG BB 3.1', 'Food', 'Yes', 84, 0, 7, 5047, 0.1656, 835.53, '11/28/2026 12:32', '11/28/2026 12:32'],
  ['00013-350', 'CHEESE/AMERICAN/SLICES', 'Food', 'No', 10, 0, 0, 100, 0.064, 6.4, '11/27/2026 09:15', '11/27/2026 09:15'],
  ['15737-090', '26MON/30OZCLRCPMCCAFE', 'Paper', '', 5, 0, 0, 50, 0.3, 15, '', ''],
];

const VARIANCE_AOA = [
  ['05183_Variance Stat_2026-11-01_to_2026-11-28'],
  ['Period: Monthly | Class: All'],
  [],
  ['Class', 'WRIN', 'Description', 'Raw Waste', 'Completed Waste', 'Expected Usage', 'Actual Usage', 'Variance', 'Yield', '$ Difference', '% Net'],
  ['Food', '00004-849', 'FRIES/440 NATURAL F16/6', 2, 0, 2499.07, 2683.69, -184.62, 83.25, -949.65, '-0.21%'],
  ['Paper', '15737-090', '26MON/30OZCLRCPMCCAFE', 0, 0, 424, 4897.5, -4473.5, 0, -782.87, '-0.17%'],
];

describe('detectOnHandWorkbook / detectVarianceWorkbook', () => {
  it('recognizes its own real shape and not the other type', () => {
    const oh = wbFromAOA(ONHAND_AOA), vr = wbFromAOA(VARIANCE_AOA);
    expect(detectOnHandWorkbook(oh)).toBe(true);
    expect(detectOnHandWorkbook(vr)).toBe(false);
    expect(detectVarianceWorkbook(vr)).toBe(true);
    expect(detectVarianceWorkbook(oh)).toBe(false);
  });
});

describe('parseOnHandData', () => {
  const rows = parseOnHandData(wbFromAOA(ONHAND_AOA), '05183_On_Hand_Inventory_2026-11-28.xlsx');

  it('extracts loc (unpadded) and period from the title row', () => {
    expect(rows.every(r => r.loc === '5183')).toBe(true);
    expect(rows.every(r => r.period === '2026-11')).toBe(true);
  });

  it('maps every column onto loadQsrOnHand()s own field names', () => {
    expect(rows[0]).toMatchObject({
      wrin: '00001-705', descr: 'BUN/REG BB 3.1', cls: 'Food',
      cases: 84, packs: 0, loose: 7, totalUnits: 5047, unitPrice: 0.1656, onHandAmt: 835.53,
      recipeItem: true,
    });
    expect(rows[0].lastCounted).toBeInstanceOf(Date);
    expect(rows[0].lastCounted.toISOString().slice(0, 10)).toBe('2026-11-28');
  });

  it('never fabricates `active` -- always null, this report has no equivalent field', () => {
    expect(rows.every(r => r.active === null)).toBe(true);
  });

  it('maps Recipe Yes/No/blank to true/false/null, not a guess', () => {
    expect(rows.find(r => r.wrin === '00001-705').recipeItem).toBe(true);
    expect(rows.find(r => r.wrin === '00013-350').recipeItem).toBe(false);
    expect(rows.find(r => r.wrin === '15737-090').recipeItem).toBe(null);
  });

  it('returns [] when the header row is not found (not this report)', () => {
    expect(parseOnHandData(wbFromAOA([['nothing here']]), 'x.xlsx')).toEqual([]);
  });
});

describe('parseVarianceData', () => {
  const rows = parseVarianceData(wbFromAOA(VARIANCE_AOA), '05183_Variance_Stat_2026-11-01_to_2026-11-28.xlsx');

  it('extracts loc and the RANGE START month as period', () => {
    expect(rows.every(r => r.loc === '5183')).toBe(true);
    expect(rows.every(r => r.period === '2026-11')).toBe(true);
  });

  it('maps every column onto loadQsrVarianceStat()s own field names', () => {
    expect(rows[0]).toMatchObject({
      wrin: '00004-849', cls: 'Food', descr: 'FRIES/440 NATURAL F16/6',
      rawWaste: 2, compWaste: 0, expUsage: 2499.07, actUsage: 2683.69,
      variance: -184.62, yield: 83.25, dolDiff: -949.65,
    });
  });

  it('parses "% Net" as the displayed percent NUMBER, matching mapVarianceRows() convention (not a /100 fraction)', () => {
    expect(rows[0].pctOfSales).toBeCloseTo(-0.21, 5);
    expect(rows[1].pctOfSales).toBeCloseTo(-0.17, 5);
  });

  it('never fabricates yieldLo/yieldHi/rawItemId -- always null, this report has no equivalent fields', () => {
    expect(rows.every(r => r.yieldLo === null && r.yieldHi === null && r.rawItemId === null)).toBe(true);
  });
});

describe('detectType — On-Hand / Variance Stat / Inventory Summary & Usage filenames', () => {
  it('detects an On-Hand export by filename hint alone (before any content-sniff)', () => {
    expect(detectType('05183_On_Hand_Inventory_2026-11-28.xlsx', null).type).toBe('onhand');
    expect(detectType('05183 On Hand Inventory 2026-11-28.xlsx', null).type).toBe('onhand');
  });

  it('detects a Variance Stat export by filename hint alone', () => {
    expect(detectType('05183_Variance_Stat_2026-11-01_to_2026-11-28.xlsx', null).type).toBe('variance');
  });

  it('falls back to content-sniff when the filename gives no hint at all', () => {
    const renamed = 'export (3).xlsx';
    expect(detectType(renamed, wbFromAOA(ONHAND_AOA)).type).toBe('onhand');
    expect(detectType(renamed, wbFromAOA(VARIANCE_AOA)).type).toBe('variance');
  });

  // Dispatch (2026-11-28): the owner's own real "Inventory Summary and Usage" export saves as
  // "..._Inventory_Summary_and_Usage_..." (OS/browser rewrites spaces to underscores) -- the
  // old space-only check (`fn.includes('inventory summary')`) never matched it, same filename-
  // drift failure class the Labor Analysis Summary Report check already guards against with its
  // own dual space/underscore match.
  it('detects Inventory Summary & Usage with EITHER space or underscore separators', () => {
    expect(detectType('05183 - Inventory Summary and Usage.xlsx', null).type).toBe('inventory');
    expect(detectType('05183_Inventory_Summary_and_Usage_2026-11-01_to_2026-11-28.xlsx', null).type).toBe('inventory');
  });
});

describe('mergeManualGapFill', () => {
  const cloud = [
    { loc: '5183', wrin: '00001-705', onHandAmt: 100 },
    { loc: '5183', wrin: '00002-678', onHandAmt: 200 },
  ];

  it('never overrides a (loc,wrin) the cloud already covers', () => {
    const manual = [{ loc: '5183', wrin: '00001-705', onHandAmt: 999 }];
    const merged = mergeManualGapFill(cloud, manual);
    expect(merged).toHaveLength(2);
    expect(merged.find(r => r.wrin === '00001-705').onHandAmt).toBe(100);
  });

  it('adds a manual row for a genuinely new (loc,wrin) the cloud has no data for', () => {
    const manual = [{ loc: '5183', wrin: '00099-999', onHandAmt: 42 }];
    const merged = mergeManualGapFill(cloud, manual);
    expect(merged).toHaveLength(3);
    expect(merged.find(r => r.wrin === '00099-999').onHandAmt).toBe(42);
  });

  it('is a no-op gap-fill when nothing was manually uploaded (session-only, nothing to merge)', () => {
    expect(mergeManualGapFill(cloud, [])).toEqual(cloud);
    expect(mergeManualGapFill(cloud, undefined)).toEqual(cloud);
  });

  it('returns just the manual rows when the cloud itself returned nothing for this period', () => {
    const manual = [{ loc: '5183', wrin: '00001-705', onHandAmt: 50 }];
    expect(mergeManualGapFill([], manual)).toEqual(manual);
    expect(mergeManualGapFill(undefined, manual)).toEqual(manual);
  });
});
