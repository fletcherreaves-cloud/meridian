import { describe, it, expect } from 'vitest';
import { computeCountProgress, diagnoseIncompleteCount, computeMissedCountItems, missedItemsFromSessions, isOpsSupply } from '../engine/eom-inventory.js';
import { formatDiagnosisReport } from '../engine/eom-diagnosis.js';

const period = '2027-01', asOf = new Date('2027-01-31T15:00:00');
const row = (wrin, descr, cls, lastCounted, onHandAmt = 50) => ({ loc: '3708', wrin, descr, cls, lastCounted, onHandAmt, totalUnits: 5, updatedAt: '2027-01-31T14:00:00Z' });
const rows = [
  row('f1', 'BEEF', 'Food', '2027-01-30'), row('c1', 'KETCHUP', 'Condiment', '2027-01-30'), row('p1', 'FRY BAG', 'Paper', '2027-01-30'),
  row('n1', 'UNO TOY/HM27', 'Non Product', '2027-01-31'), row('n2', 'GENERIC/HMC27/300', 'Non Product', null, 170),
  row('s1', 'DEGREASER/HEAVY DUTY', 'Other', null, 900), row('s2', 'LAUNDRY BLEACH', 'Operating Supplies', null, 800),
  row('x1', 'MYSTERY ITEM', '', null, 20),
];

describe('operating supplies are left out of the EOM count', () => {
  it('matches the supply labels only, never a blank class or Non Product', () => {
    expect(['Other', 'Ops Supplies', 'Operating Supplies'].every(isOpsSupply)).toBe(true);
    expect(['', null, 'Non Product', 'Non-Product', 'Paper', 'Food'].some(isOpsSupply)).toBe(false);
  });
  it('uncounted list keeps the Happy Meal carton and the blank-class item, drops the supplies', () => {
    expect(diagnoseIncompleteCount(rows, { period, asOf }).uncounted.map(u => u.wrin).sort()).toEqual(['n2', 'x1']);
  });
  it('progress grades Non-Product on toys and cartons only', () => {
    const p = computeCountProgress(rows, { period, asOf });
    expect(p.byClass.nonproduct).toMatchObject({ total: 2, counted: 1 });
    expect(p.itemsTotal).toBe(6);
  });
  it('the Food-Cost Diagnosis names the Happy Meal carton as due and never the degreaser', () => {
    const md = formatDiagnosisReport({ store: '3708', storeName: 'Test', period, variance: [], findings: [], pending: [] }, { incomplete: diagnoseIncompleteCount(rows, { period, asOf }), asOf });
    expect(md).toContain('GENERIC/HMC27/300');
    expect(md).not.toMatch(/DEGREASER|BLEACH/);
  });
  it('the missed-count lists, live and frozen, leave supplies out', () => {
    expect(computeMissedCountItems(rows, { period }).items.map(i => i.wrin).filter(w => w.startsWith('s'))).toEqual([]);
    const out = missedItemsFromSessions([{ loc: '3708', countDate: '2027-01-31', cls: 'Other', classTotal: 9, itemsCounted: 1, missingItems: [{ wrin: 's1', descr: 'X' }] }], { loc: '3708', asOf: '2027-01-31' });
    expect(out).toEqual({});
  });
});
