import { describe, it, expect } from 'vitest';
import { runDiagnosis, formatDiagnosisReport } from '../engine/eom-diagnosis.js';
import { diagnoseIncompleteCount } from '../engine/eom-inventory.js';

const period = '2027-01', lastDay = new Date('2027-01-31T15:00:00'), midMonth = new Date('2027-01-20T15:00:00');
const oh = (wrin, descr, cls, lastCounted, onHandAmt = 60, totalUnits = 5) => ({ loc: '3708', wrin, descr, cls, lastCounted, onHandAmt, totalUnits, updatedAt: '2027-01-31T14:00:00Z' });
const report = (data, asOf = lastDay, opts = {}) => {
  const result = runDiagnosis({ store: '3708', storeName: 'Test', period, asOf, data });
  return formatDiagnosisReport(result, { incomplete: diagnoseIncompleteCount(data.onHand || [], { period, asOf }), asOf, ...opts });
};
const v = (wrin, descr, cls, dolDiff, extra = {}) => ({ wrin, descr, cls, dolDiff, variance: dolDiff, rawWaste: 1, compWaste: 1, ...extra });
const some = [v('v1', 'BUN', 'Food', -80)];

describe('Food-Cost Diagnosis quick fixes', () => {
  const onHand = [
    oh('f1', 'BEEF PATTIES', 'Food', '2027-01-30'), oh('n1', 'POKEMON TOY', 'Non Product', null, 170),
    oh('r1', 'RETIRED SAUCE', 'Food', '2026-12-16'), oh('r2', 'OLD BAG', 'Paper', '2026-11-28'),
  ];
  it('Non-Product is due today everywhere on the last day, and expected everywhere before it', () => {
    const last = report({ onHand, variance: some });
    expect(last).toMatch(/1 Non-Product item \(.*\) not yet counted\*\* — due today/);
    expect(last).toMatch(/\| POKEMON TOY \|/);
    expect(last).not.toMatch(/EXPECTED|not a gap/);
    const mid = report({ onHand, variance: some }, midMonth);
    expect(mid).toMatch(/EXPECTED/);
    expect(mid).not.toMatch(/due today — it's the last day/i);
  });
  it('retired items are not reported as uncounted food or paper in Systemic patterns', () => {
    const f = runDiagnosis({ store: '3708', period, asOf: lastDay, data: { onHand, variance: some } }).findings.find(x => x.checkId === 'incomplete-count');
    expect(f.title).toMatch(/^1 item still uncounted/);
    expect(f.data).toMatchObject({ fcCount: 0, paperCount: 0, nonProductPending: 1 });
  });
  it('proteins short together asks about meals and never says theft', () => {
    const md = report({ onHand, variance: [v('a', 'BEEF PATTY', 'Food', -90), v('b', 'BACON', 'Food', -90), v('c', 'NUGGETS CHICKEN', 'Food', -90)] });
    expect(md).toMatch(/meals aren't being rung up/);
    expect(md).not.toMatch(/theft/i);
  });
  it('a fry carton is not fries; real fries still are', () => {
    const f = runDiagnosis({ store: '3708', period, asOf: lastDay, data: { variance: [v('a', 'CARTON/LARGE FRY', 'Paper', 41), v('b', 'FRIES/440 NATURAL', 'Food', 60)] } }).findings.filter(x => x.checkId === 'unrealistic-over');
    expect(f.map(x => x.data.wrin)).toEqual(['b']);
    expect(f[0].detail).not.toMatch(/droves|shorted/);
  });
  it('rolled-up blocks start at a full sentence, with each number on its own line', () => {
    const md = report({ onHand, variance: [v('a', 'SUGAR', 'Condiment', 5, { actUsage: -32.6 }), v('b', 'SUNDAE CUP', 'Paper', 5, { actUsage: -711 }), ...some] });
    expect(md).toMatch(/Negative usage — 2 items\.\*\* Usage can't be below zero: the ending count/);
    expect(md).toMatch(/- SUNDAE CUP -711/);
    const neg = report({ onHand: [...onHand, oh('x', 'ICE MIX', 'Food', '2027-01-30', -90, -3), oh('y', 'CHEESE', 'Food', '2027-01-30', -75, -9)], variance: some });
    expect(neg).toMatch(/items\.\*\* (A store can't hold less than zero|Usually an)/);
    expect(neg).not.toMatch(/shows [—.]/);
  });
  it('small negative balances are one line; operating supplies are not in it', () => {
    const md = report({ onHand: [...onHand, oh('x', 'ICE MIX', 'Food', '2027-01-30', -9, -3), oh('y', 'CHEESE', 'Food', '2027-01-30', -28, -9), oh('z', 'BLEACH', 'Other', null, -400, -9)], variance: some });
    expect(md).toMatch(/2 items show a small balance below zero \(largest: CHEESE, \$28\)/);
    expect(md).not.toMatch(/BLEACH/);
  });
});
