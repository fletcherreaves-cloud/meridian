// @ts-nocheck
// Payroll Entry List -- 4-pay-period trailing average hours (owner ask, 2026-12-14). See
// memory/plan-payroll-hours-trailing-average-2026-12-14.md for the full ask and the three
// AskUserQuestion-locked decisions this covers. Pure math + classification only -- no Supabase
// dependency in either src/engine/payroll-hours.js or src/engine/time-off-grants.js, same
// "cheap to test directly" reasoning this repo's other engine-file tests already use.
//
// All fixtures are 100% synthetic (fake geids, fake hours/dates) -- this repo's standing
// PII-fixture discipline (never a real sample row in a test file).
import { describe, it, expect } from 'vitest';
import { trailingAvgHoursForPeriods, avgHoursPerDayByGeid, classifyAndAverage } from '../engine/payroll-hours.js';
import { classifyPayBasis, isTierLabelSalaried, tierLabelForJobCode, GRANT_TABLE_BY_JOB_CODE } from '../engine/time-off-grants.js';

describe('trailingAvgHoursForPeriods -- the math (owner spec, 2026-12-14)', () => {
  it('sums Regular + Overtime rows for the SAME period into one period total', () => {
    const rows = [
      { geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 70, isFinal: true },
      { geid: 'g1', payType: 'Overtime', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 5, isFinal: true },
    ];
    const res = trailingAvgHoursForPeriods(rows);
    expect(res.totalHours).toBe(75);
    expect(res.totalWeeks).toBe(2); // 14 days inclusive / 7
    expect(res.avgHoursPerWeek).toBe(37.5);
    expect(res.avgHoursPerDay).toBe(7.5); // explicit 5-day-week basis
    expect(res.periodsUsed).toBe(1);
  });

  it('uses the 4 MOST RECENT closed periods, real week-span (not an assumed-biweekly constant)', () => {
    const rows = [
      { geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 70, isFinal: true },
      { geid: 'g1', payType: 'Regular', periodStart: '2026-10-18', periodEnd: '2026-10-31', totalHours: 68, isFinal: true },
      { geid: 'g1', payType: 'Regular', periodStart: '2026-10-04', periodEnd: '2026-10-17', totalHours: 72, isFinal: null },
      { geid: 'g1', payType: 'Regular', periodStart: '2026-09-20', periodEnd: '2026-10-03', totalHours: 60, isFinal: true },
      // a 5th, OLDER closed period -- must be dropped, only the most recent 4 count
      { geid: 'g1', payType: 'Regular', periodStart: '2026-09-06', periodEnd: '2026-09-19', totalHours: 999, isFinal: true },
    ];
    const res = trailingAvgHoursForPeriods(rows);
    expect(res.periodsUsed).toBe(4);
    expect(res.totalHours).toBe(270); // 70+68+72+60, NOT +999
    expect(res.totalWeeks).toBe(8); // 4 periods x 14 days / 7, each measured from real dates
    expect(res.avgHoursPerDay).toBe((270 / 8) / 5);
  });

  it('a REAL 7-day period contributes exactly 1 week, not a hardcoded 2 -- proves the span is measured, not assumed', () => {
    const rows = [{ geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-07', totalHours: 35, isFinal: true }];
    const res = trailingAvgHoursForPeriods(rows);
    expect(res.totalWeeks).toBe(1);
    expect(res.avgHoursPerWeek).toBe(35);
  });

  it('isFinal !== false -- true AND null/undefined both count as closed, only an explicit false excludes', () => {
    const base = { geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 70 };
    expect(trailingAvgHoursForPeriods([{ ...base, isFinal: true }]).totalHours).toBe(70);
    expect(trailingAvgHoursForPeriods([{ ...base, isFinal: null }]).totalHours).toBe(70);
    expect(trailingAvgHoursForPeriods([{ ...base }]).totalHours).toBe(70); // isFinal entirely absent
    expect(trailingAvgHoursForPeriods([{ ...base, isFinal: false }])).toBeNull(); // the ONE excluded case
  });

  it('a period with no real periodEnd (an in-progress period) is dropped, never guessed at', () => {
    const rows = [
      { geid: 'g1', payType: 'Regular', periodStart: '2026-11-15', periodEnd: null, totalHours: 30, isFinal: true },
      { geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 70, isFinal: true },
    ];
    const res = trailingAvgHoursForPeriods(rows);
    expect(res.periodsUsed).toBe(1);
    expect(res.totalHours).toBe(70); // the open period's 30 hours never counted
  });

  it('decision #2 (owner-locked 2026-12-14): a new hire with 1-3 closed periods averages what exists, never blocked on a fixed count', () => {
    const onePeriod = [{ geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 40, isFinal: true }];
    expect(trailingAvgHoursForPeriods(onePeriod).periodsUsed).toBe(1);

    const twoPeriods = [
      ...onePeriod,
      { geid: 'g1', payType: 'Regular', periodStart: '2026-10-18', periodEnd: '2026-10-31', totalHours: 36, isFinal: true },
    ];
    const res2 = trailingAvgHoursForPeriods(twoPeriods);
    expect(res2.periodsUsed).toBe(2);
    expect(res2.totalHours).toBe(76);
    expect(res2.avgHoursPerDay).toBe((76 / 4) / 5);
  });

  it('no usable periods at all (no data, or every row excluded) -> null, never a fabricated 0', () => {
    expect(trailingAvgHoursForPeriods([])).toBeNull();
    expect(trailingAvgHoursForPeriods([{ geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: null, totalHours: 10, isFinal: false }])).toBeNull();
  });
});

describe('avgHoursPerDayByGeid -- groups a geid-mixed read, one real caller entry point', () => {
  it('splits rows by geid and computes each independently', () => {
    const rows = [
      { geid: 'g1', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 70, isFinal: true },
      { geid: 'g2', payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-07', totalHours: 20, isFinal: true },
    ];
    const byGeid = avgHoursPerDayByGeid(rows);
    expect(byGeid.get('g1').avgHoursPerDay).toBe((70 / 2) / 5);
    expect(byGeid.get('g2').avgHoursPerDay).toBe(20 / 5);
  });

  it('a geid with no usable closed periods is simply absent from the map -- never a zero', () => {
    const rows = [{ geid: 'g3', payType: 'Regular', periodStart: '2026-11-01', periodEnd: null, totalHours: 10, isFinal: false }];
    expect(avgHoursPerDayByGeid(rows).has('g3')).toBe(false);
  });

  it('rows with no geid at all are ignored, not thrown on', () => {
    expect(() => avgHoursPerDayByGeid([{ payType: 'Regular', periodStart: '2026-11-01', periodEnd: '2026-11-14', totalHours: 10 }])).not.toThrow();
  });
});

describe('classifyPayBasis / tierLabelForJobCode / isTierLabelSalaried -- decision #1 (owner-locked 2026-12-14)', () => {
  it('Certified Shift Manager (JTC 647) defaults to hourly', () => {
    expect(classifyPayBasis({ jobTitleCode: '00647' })).toBe('hourly');
  });
  it('a tier label containing "Salaried" classifies salaried', () => {
    expect(classifyPayBasis({ jobTitleCode: '00845' })).toBe('salaried'); // Salaried Assistant Manager
    expect(classifyPayBasis({ jobTitleCode: '00846' })).toBe('salaried');
  });
  it('the "GM / Area Supervisor (Dept 30)" tier classifies salaried even though its label has no "Salaried" substring', () => {
    expect(classifyPayBasis({ jobTitleCode: '00045' })).toBe('salaried');
    expect(classifyPayBasis({ jobTitleCode: '00541' })).toBe('salaried');
    expect(classifyPayBasis({ jobTitleCode: '00641' })).toBe('salaried');
  });
  it('an unmapped job code, or none at all, defaults to hourly ("everything else... by default")', () => {
    expect(classifyPayBasis({ jobTitleCode: '09999' })).toBe('hourly');
    expect(classifyPayBasis({ jobTitleCode: null })).toBe('hourly');
    expect(classifyPayBasis({})).toBe('hourly');
  });
  it('tierLabelForJobCode/isTierLabelSalaried compose to the same answer classifyPayBasis gives', () => {
    const label = tierLabelForJobCode('00045', GRANT_TABLE_BY_JOB_CODE);
    expect(label).toBe('GM / Area Supervisor (Dept 30)');
    expect(isTierLabelSalaried(label)).toBe(true);
    expect(isTierLabelSalaried(null)).toBe(false);
    expect(isTierLabelSalaried('Hourly Assistant/Dept Manager')).toBe(false);
  });
  it('a DB-backed jobCodeTable (jobCodeTableFromTiers shape) is honored over the hardcoded fallback', () => {
    const custom = { '00647': { label: 'Totally Salaried Now' } };
    expect(classifyPayBasis({ jobTitleCode: '00647', jobCodeTable: custom })).toBe('salaried');
  });

  describe('payBasisOverrides -- the per-person plumbing built ahead of the owner\'s exception list', () => {
    it('an override wins over the tier default, in both directions', () => {
      expect(classifyPayBasis({ personId: 'p1', jobTitleCode: '00647', payBasisOverrides: { p1: 'salaried' } })).toBe('salaried');
      expect(classifyPayBasis({ personId: 'p2', jobTitleCode: '00845', payBasisOverrides: { p2: 'hourly' } })).toBe('hourly');
    });
    it('a person absent from the override map, or an invalid stored value, falls through to the tier default', () => {
      expect(classifyPayBasis({ personId: 'p3', jobTitleCode: '00647', payBasisOverrides: { someoneElse: 'salaried' } })).toBe('hourly');
      expect(classifyPayBasis({ personId: 'p3', jobTitleCode: '00845', payBasisOverrides: { p3: 'bogus-value' } })).toBe('salaried');
    });
    it('no personId at all never throws and never matches an override', () => {
      expect(classifyPayBasis({ jobTitleCode: '00647', payBasisOverrides: { '': 'salaried' } })).toBe('hourly');
    });
  });
});

describe('classifyAndAverage -- wiring the math + classification into fmtDaysCount-ready policies', () => {
  const policiesHoursMode = { unitsByBucket: { vacation: { displayUnit: 'hours', hoursPerDay: 8 } } };

  it('a SALARIED person never gets the override, regardless of any average on file', () => {
    const res = classifyAndAverage({
      personId: 'p1', bucket: 'vacation', jobTitleCode: '00845', // Salaried Assistant Manager
      avgHoursPerDayByPersonId: new Map([['p1', 6.5]]), policies: policiesHoursMode,
    });
    expect(res.basis).toBe('salaried');
    expect(res.source).toBe('flat');
    expect(res.policies).toBe(policiesHoursMode); // unchanged, same reference
  });

  it('an HOURLY person with a real average gets it substituted into unitsByBucket[bucket].hoursPerDay', () => {
    const res = classifyAndAverage({
      personId: 'p2', bucket: 'vacation', jobTitleCode: '00647', // Certified Shift Manager -> hourly
      avgHoursPerDayByPersonId: new Map([['p2', 6.4]]), policies: policiesHoursMode,
    });
    expect(res.basis).toBe('hourly');
    expect(res.source).toBe('trailing_avg');
    expect(res.avgHoursPerDay).toBe(6.4);
    expect(res.policies.unitsByBucket.vacation.hoursPerDay).toBe(6.4);
    // displayUnit on that bucket is preserved, not clobbered by the override
    expect(res.policies.unitsByBucket.vacation.displayUnit).toBe('hours');
    // a DIFFERENT bucket already on the policies object is untouched
    expect(res.policies.unitsByBucket.vacation).not.toBe(policiesHoursMode.unitsByBucket.vacation);
  });

  it('an HOURLY person with NO average on file (brand-new hire, zero closed periods, or no geid resolved) falls through to the flat default', () => {
    const res = classifyAndAverage({ personId: 'p3', bucket: 'vacation', jobTitleCode: '00647', avgHoursPerDayByPersonId: new Map(), policies: policiesHoursMode });
    expect(res.basis).toBe('hourly');
    expect(res.source).toBe('flat_no_history');
    expect(res.policies).toBe(policiesHoursMode);
  });

  it('no personId / no avgHoursPerDayByPersonId map at all never throws', () => {
    expect(() => classifyAndAverage({ bucket: 'vacation', jobTitleCode: '00647', policies: policiesHoursMode })).not.toThrow();
  });
});
