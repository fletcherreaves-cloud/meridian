// @ts-nocheck
// Card req-1797474900003 phase 1. Synthetic fixtures only (no owner workbook values).
import { describe, it, expect } from 'vitest';
import { resolveTarget, DAILY_YEARLY_TARGETS_FROM } from '../engine/target-resolver.js';
import { computeTargetsVsActual, DAILY_TARGET_METRICS } from '../engine/targets-vs-actual.js';
import { DEFAULT_TARGETS } from '../constants.js';

const D = (iso) => new Date(iso + 'T00:00:00');
const data = {
  yearly: {
    2027: {
      '9001': { tBonusLabor: 0.20, tBonusFOB: 0.04, tBonusOepe: 150, tOepe: 140, tOepePk1: 130, tOepePk2: 135, tOepePk3: 145, tOepeDay: 160, tKvstDay: 50, tParkDay: 0.1, tMcdGCRD: 60, tTpph: 5.5, tYearSales: 5e6 },
      '9002': { tBonusLabor: 0.21, tOepeDay: 170, tKvstDay: 55, tParkDay: 0.12 }, // no McDelivery targets (NULL stripped)
    },
  },
  monthly: {
    '2026-11': { '9001': { tCrewLabor: 0.22, tTpph: 5.0 } },
    '2026-12': { '9001': { tCrewLabor: 0.23, tTpph: 5.1 } },
    '2027-1': { '9001': { tCrewLabor: 0.24, tBonusLabor: 0.25, tFOBBonusBase: 0.04, tTpph: 5.6 } },
  },
};

describe('month follows the date viewed (DONE WHEN 2)', () => {
  it('an earlier month uses that month, not the latest upload', () => {
    expect(resolveTarget('9001', '2026-11-15', 'laborPct', 'plan', data).value).toBe(0.22);
    expect(resolveTarget('9001', '2026-12-15', 'laborPct', 'plan', data).value).toBe(0.23);
    expect(resolveTarget('9001', '2027-01-15', 'laborPct', 'plan', data).value).toBe(0.24);
  });
  it('a month with no monthly row is not filled from a different month', () => {
    const r = resolveTarget('9001', '2026-10-15', 'laborPct', 'plan', data);
    expect(r.value).toBeNull();
    expect(r.basis.monthlyRow).toBe(false);
  });
  it('same-target yearly fallback is labeled, and only for declared metrics', () => {
    const r = resolveTarget('9001', '2027-02-15', 'tpph', 'plan', data);
    expect(r.value).toBe(5.5); expect(r.source).toBe('yearly-fallback');
    expect(r.flags.map(f => f.code)).toContain('monthly-missing-used-yearly');
    expect(resolveTarget('9001', '2027-02-15', 'laborPct', 'plan', data).value).toBeNull();
  });
});

describe('bonus targets come from the yearly fields (DONE WHEN 3)', () => {
  it('a monthly bonus that differs is flagged and the yearly value is used', () => {
    const r = resolveTarget('9001', '2027-01-15', 'laborPct', 'bonus', data);
    expect(r.value).toBe(0.20);
    expect(r.source).toBe('yearly');
    const f = r.flags.find(x => x.code === 'monthly-bonus-differs');
    expect(f).toMatchObject({ month: '2027-1', monthly: 0.25, yearly: 0.20, viewed: true });
  });
  it('a later month that differs is flagged even when another month is viewed', () => {
    const r = resolveTarget('9001', '2027-02-15', 'laborPct', 'bonus', data);
    expect(r.value).toBe(0.20);
    expect(r.flags.find(x => x.code === 'monthly-bonus-differs').viewed).toBe(false);
  });
  it('bonus FOB reads the yearly field and flags a differing monthly bonus base', () => {
    const d2 = { ...data, monthly: { '2027-1': { '9001': { tFOBBonusBase: 0.05 } } } };
    const r = resolveTarget('9001', '2027-01-10', 'fobPct', 'bonus', d2);
    expect(r.value).toBe(0.04);
    expect(r.flags[0].code).toBe('monthly-bonus-differs');
  });
  it('an equal monthly value raises no flag; a monthly value with no yearly one is ignored, not used', () => {
    const same = resolveTarget('9001', '2027-01-10', 'fobPct', 'bonus', data);
    expect(same.value).toBe(0.04); expect(same.flags).toEqual([]);
    const none = resolveTarget('9003', '2027-01-10', 'laborPct', 'bonus', { yearly: {}, monthly: { '2027-1': { '9003': { tBonusLabor: 0.3 } } } });
    expect(none.value).toBeNull();
    expect(none.flags[0].code).toBe('monthly-bonus-ignored');
  });
  it('no cross-lens substitution: missing bonus labor never becomes plan labor', () => {
    const r = resolveTarget('9001', '2026-12-15', 'laborPct', 'bonus', { yearly: {}, monthly: data.monthly });
    expect(r.value).toBeNull();
  });
});

describe('lenses and null-not-0', () => {
  it('peak, total-day and bonus OEPE are separate targets', () => {
    expect(resolveTarget('9001', '2027-01-05', 'oepe.pk2', 'peak', data).value).toBe(135);
    expect(resolveTarget('9001', '2027-01-05', 'oepe', 'peak', data).value).toBe(140);
    expect(resolveTarget('9001', '2027-01-05', 'oepe', 'day', data).value).toBe(160);
    expect(resolveTarget('9001', '2027-01-05', 'oepe', 'bonus', data).value).toBe(150);
  });
  it('a store with no McDelivery target gets null, never 0 or a default', () => {
    const defaults = { 9002: { tMcdGCRD: 99 } };
    const r = resolveTarget('9002', '2027-01-05', 'mcdGcrd', 'yearly', data, { defaults });
    expect(r.value).toBeNull(); expect(r.value).not.toBe(0); expect(r.source).toBeNull();
    expect(resolveTarget('9001', '2027-01-05', 'mcdGcrd', 'yearly', data).value).toBe(60);
  });
  it('overrides win, store over company, for the field the lens reads (this month only)', () => {
    const per = { year: 2027, month: 1 };
    const overrides = [
      { scope_type: 'company', scope_id: 'ALL', field: 'tMcdWait', value: 300, ...per },
      { scope_type: 'store', scope_id: '9001', field: 'tMcdWait', value: 240, ...per },
    ];
    const r = resolveTarget('9001', '2027-01-05', 'mcdWait', 'yearly', { ...data, overrides });
    expect(r.value).toBe(240); expect(r.source).toBe('override:store');
    expect(r.override).toMatchObject({ scope: 'store', year: 2027, month: 1 });
    expect(resolveTarget('9002', '2027-01-05', 'mcdWait', 'yearly', { ...data, overrides }).value).toBe(300);
  });
  it('unknown lens or metric returns null with a flag', () => {
    expect(resolveTarget('9001', '2027-01-05', 'oepe', 'plan', data).flags[0].code).toBe('unknown-metric-or-lens');
  });
});

describe('Daily tab date gate (D8)', () => {
  const locA = Object.keys(DEFAULT_TARGETS)[0];
  const allYearlyTargets = { 2027: { [locA]: { tOepeDay: 161, tKvstDay: 51, tParkDay: 0.11 } }, 2026: { [locA]: { tOepe: 1 } } };
  const run = (e) => computeTargetsVsActual({}, [locA], { which: 'daily', range: { s: D('2026-12-20'), e: D(e) }, allYearlyTargets })[0].metrics;
  const by = (ms, k) => ms.find(m => m.key === k);
  it('before 2027-01-01 the Daily tab keeps today\'s DEFAULT_TARGETS values', () => {
    const ms = run('2026-12-31');
    expect(by(ms, 'oepe').target).toBe(DEFAULT_TARGETS[locA].tOepe);
    expect(by(ms, 'oepe').targetSource).toBeNull();
    expect(by(ms, 'park').target).toBe(DEFAULT_TARGETS[locA].tPark);
  });
  it('the gate is local-date based: a range ending on Jan 1 is 2027', () => {
    expect(DAILY_YEARLY_TARGETS_FROM).toBe('2027-01-01');
    const ms = run('2027-01-01');
    expect(by(ms, 'oepe').target).toBe(161);
    expect(by(ms, 'kvst').target).toBe(51);
    expect(by(ms, 'park').target).toBe(0.11);
    expect(by(ms, 'oepe').targetSource).toBe('yearly-total-day');
  });
  it('metrics with no yearly field keep today\'s value on and after the gate', () => {
    const ms = run('2027-01-10');
    for (const k of ['avgCheck', 'tRedAPct', 'tRedBPct', 'posOverPct', 'cashOSPct', 'drawerOpens', 'promoPct']) {
      const f = DAILY_TARGET_METRICS.find(m => m.key === k).targetField;
      expect(by(ms, k).target).toBe(DEFAULT_TARGETS[locA][f] ?? null);
    }
  });
  it('a store with no 2027 yearly row keeps today\'s value; a blank cell on a real row stays null', () => {
    const locB = Object.keys(DEFAULT_TARGETS)[1];
    const yearly = { 2027: { [locA]: { tOepeDay: 161 } } };
    const r = computeTargetsVsActual({}, [locA, locB], { which: 'daily', range: { s: D('2027-01-01'), e: D('2027-01-07') }, allYearlyTargets: yearly });
    expect(by(r[0].metrics, 'kvst').target).toBeNull();           // real row, blank cell
    expect(by(r[1].metrics, 'oepe').target).toBe(DEFAULT_TARGETS[locB].tOepe); // no 2027 row at all
  });
});
