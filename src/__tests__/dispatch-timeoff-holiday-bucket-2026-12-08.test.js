// @ts-nocheck
// Holiday bucket (owner ask, 2026-12-08: "add holiday days to app so they can be accounted for
// as well... holiday requests should be locked to 1 day at a time and do not carry over month to
// month. benefits guide outlines which role level gets which holidays"). Pure-logic tests only --
// no Supabase I/O, same split as time-off-grants.test.js/time-off-engine.test.js.
import { describe, it, expect } from 'vitest';
import {
  computeAutoGrantEntitlement, autoGrantForRosterRow, jobCodeTableFromTiers, GRANT_TABLE_BY_JOB_CODE,
  HOLIDAY_MONTHS, HOLIDAY_MONTH_SET, holidayLabelForMonth,
} from '../engine/time-off-grants.js';
import {
  holidayMonthInfo, holidayMonthAlreadyUsed, holidayAdjacencyConflict, holidayReminderCandidates,
} from '../engine/time-off.js';

describe('GRANT_TABLE_BY_JOB_CODE holidaysPerYear', () => {
  it('GM/Area Supervisor (00045, 00541, 00641) get 3 holidays/year -- the only tier the benefit guide names', () => {
    for (const code of ['00045', '00541', '00641']) {
      expect(GRANT_TABLE_BY_JOB_CODE[code].holidaysPerYear).toBe(3);
    }
  });

  it('every other mapped tier gets 0 -- Certified Shift Manager, Hourly/Salaried Assistant Manager are each named individually and none mention holidays', () => {
    for (const [code, t] of Object.entries(GRANT_TABLE_BY_JOB_CODE)) {
      if (['00045', '00541', '00641'].includes(code)) continue;
      expect(t.holidaysPerYear || 0).toBe(0);
    }
  });
});

describe('HOLIDAY_MONTHS / holidayLabelForMonth', () => {
  it('exactly 3 fixed-month holidays -- May (Memorial Day), November (Thanksgiving), December (Christmas)', () => {
    expect(HOLIDAY_MONTHS).toHaveLength(3);
    expect(HOLIDAY_MONTH_SET).toEqual(new Set([5, 11, 12]));
  });

  it('holidayLabelForMonth resolves the right label, and null for a non-holiday month', () => {
    expect(holidayLabelForMonth(5)).toBe('Memorial Day');
    expect(holidayLabelForMonth(11)).toBe('Thanksgiving');
    expect(holidayLabelForMonth(12)).toBe('Christmas');
    expect(holidayLabelForMonth(6)).toBe(null);
    expect(holidayLabelForMonth('11')).toBe('Thanksgiving'); // string coercion, matches real-world startDate.slice() callers
  });
});

describe('computeAutoGrantEntitlement holidaysPerYear propagation', () => {
  it('an eligible GM (00045) gets holidaysPerYear:3 alongside vacation/PTO', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00045', hireDate: '2020-01-01', asOfYear: 2026 });
    expect(out.eligible).toBe(true);
    expect(out.holidaysPerYear).toBe(3);
  });

  it('an eligible Certified Shift Manager (00647) gets holidaysPerYear:0 -- eligible for vacation/PTO, not holidays', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2020-01-01', asOfYear: 2026 });
    expect(out.eligible).toBe(true);
    expect(out.holidaysPerYear).toBe(0);
  });

  it('unmapped job code -> holidaysPerYear:0, even with a fallback (fallback never grants holidays -- no org-wide holiday default exists)', () => {
    const out = computeAutoGrantEntitlement({
      jobTitleCode: '00650', hireDate: '2020-01-01', asOfYear: 2026,
      fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 2 },
    });
    expect(out.eligible).toBe(true); // fallback makes vacation/PTO eligible
    expect(out.holidaysPerYear).toBe(0); // but never holidays
  });

  it('no hire date -> holidaysPerYear:0', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00045', hireDate: null, asOfYear: 2026 });
    expect(out.eligible).toBe(false);
    expect(out.holidaysPerYear).toBe(0);
  });

  it('not yet eligible (tenure gate) -> holidaysPerYear:0', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00045', hireDate: '2026-06-01', asOfYear: 2026 });
    expect(out.eligible).toBe(false);
    expect(out.reason).toBe('not_yet_eligible');
    expect(out.holidaysPerYear).toBe(0);
  });
});

describe('autoGrantForRosterRow holidaysPerYear passthrough', () => {
  it('passes holidaysPerYear through unchanged for a real roster row', () => {
    const row = { jobTitleCode: '00045', personKey: 'p1' };
    const out = autoGrantForRosterRow(row, { hireDateByKey: { p1: '2020-01-01' }, asOfYear: 2026 });
    expect(out.eligible).toBe(true);
    expect(out.holidaysPerYear).toBe(3);
  });
});

describe('jobCodeTableFromTiers holidaysPerYear mapping', () => {
  it('maps holidaysPerYear from an admin-managed tier row, defaulting to 0 when absent', () => {
    const table = jobCodeTableFromTiers([
      { label: 'GM / Area Supervisor (Dept 30)', jobTitleCodes: ['00045'], vacationSchedule: [], ptoDaysPerYear: 5, holidaysPerYear: 3 },
      { label: 'Hourly Manager', jobTitleCodes: ['00647'], vacationSchedule: [], ptoDaysPerYear: 2 }, // no holidaysPerYear field at all
    ]);
    expect(table['00045'].holidaysPerYear).toBe(3);
    expect(table['00647'].holidaysPerYear).toBe(0);
  });
});

describe('holidayMonthInfo', () => {
  it('valid for a date in May/November/December, invalid otherwise', () => {
    expect(holidayMonthInfo('2026-05-15')).toEqual({ valid: true, label: 'Memorial Day', month: 5 });
    expect(holidayMonthInfo('2026-11-03')).toEqual({ valid: true, label: 'Thanksgiving', month: 11 });
    expect(holidayMonthInfo('2026-12-25')).toEqual({ valid: true, label: 'Christmas', month: 12 });
    expect(holidayMonthInfo('2026-06-01').valid).toBe(false);
  });

  it('handles no date / a malformed date without throwing', () => {
    expect(holidayMonthInfo(null)).toEqual({ valid: false, label: null, month: null });
    expect(holidayMonthInfo('not-a-date').valid).toBe(false);
  });
});

describe('holidayMonthAlreadyUsed', () => {
  const PERSON = 'person-1';
  it('finds an existing pending/approved holiday request in the SAME month+year', () => {
    const otherRequests = [
      { personId: PERSON, bucket: 'holiday', status: 'approved', startDate: '2026-05-04' },
      { personId: 'someone-else', bucket: 'holiday', status: 'approved', startDate: '2026-05-10' },
    ];
    const hit = holidayMonthAlreadyUsed({ personId: PERSON, startDate: '2026-05-20', otherRequests });
    expect(hit?.startDate).toBe('2026-05-04');
  });

  it('does not match a different month, a different year, a denied/cancelled request, or another bucket', () => {
    const base = { personId: PERSON, bucket: 'holiday' };
    const otherRequests = [
      { ...base, status: 'approved', startDate: '2026-11-04' }, // different month
      { ...base, status: 'approved', startDate: '2025-05-04' }, // different year
      { ...base, status: 'denied', startDate: '2026-05-04' },   // denied -- not live
      { ...base, status: 'cancelled', startDate: '2026-05-04' }, // cancelled -- not live
      { personId: PERSON, bucket: 'vacation', status: 'approved', startDate: '2026-05-04' }, // wrong bucket
    ];
    expect(holidayMonthAlreadyUsed({ personId: PERSON, startDate: '2026-05-20', otherRequests })).toBe(null);
  });

  it('returns null outside a holiday month, or with no personId/startDate', () => {
    expect(holidayMonthAlreadyUsed({ personId: PERSON, startDate: '2026-06-01', otherRequests: [] })).toBe(null);
    expect(holidayMonthAlreadyUsed({ personId: null, startDate: '2026-05-20', otherRequests: [] })).toBe(null);
  });
});

describe('holidayAdjacencyConflict', () => {
  const PERSON = 'person-1';
  it('flags a vacation/PTO request landing the day before or the day after the holiday date', () => {
    const dayBefore = [{ personId: PERSON, bucket: 'vacation', status: 'approved', startDate: '2026-05-03', endDate: '2026-05-03' }];
    expect(holidayAdjacencyConflict({ personId: PERSON, startDate: '2026-05-04', otherRequests: dayBefore })?.startDate).toBe('2026-05-03');

    const dayAfter = [{ personId: PERSON, bucket: 'pto', status: 'pending', startDate: '2026-05-05', endDate: '2026-05-05' }];
    expect(holidayAdjacencyConflict({ personId: PERSON, startDate: '2026-05-04', otherRequests: dayAfter })?.startDate).toBe('2026-05-05');
  });

  it('flags an overlapping multi-day vacation/PTO range even when neither endpoint is exactly adjacent', () => {
    const spanning = [{ personId: PERSON, bucket: 'vacation', status: 'approved', startDate: '2026-05-01', endDate: '2026-05-10' }];
    expect(holidayAdjacencyConflict({ personId: PERSON, startDate: '2026-05-04', otherRequests: spanning })).not.toBe(null);
  });

  it('does not flag a non-adjacent date, a denied request, another person, or a holiday/unpaid bucket', () => {
    const otherRequests = [
      { personId: PERSON, bucket: 'vacation', status: 'approved', startDate: '2026-05-01', endDate: '2026-05-01' }, // far before
      { personId: PERSON, bucket: 'vacation', status: 'denied', startDate: '2026-05-03', endDate: '2026-05-03' },   // denied
      { personId: 'someone-else', bucket: 'vacation', status: 'approved', startDate: '2026-05-03', endDate: '2026-05-03' }, // wrong person
      { personId: PERSON, bucket: 'holiday', status: 'approved', startDate: '2026-05-03', endDate: '2026-05-03' },  // holiday-vs-holiday is not this rule
    ];
    expect(holidayAdjacencyConflict({ personId: PERSON, startDate: '2026-05-04', otherRequests })).toBe(null);
  });
});

describe('holidayReminderCandidates', () => {
  const Y = 2026;
  it('returns [] outside a holiday month, regardless of balances', () => {
    const balances = [{ personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 }];
    const out = holidayReminderCandidates({ balances, requests: [], today: new Date(Y, 5, 15) }); // June
    expect(out).toEqual([]);
  });

  it('includes a person with available holiday days and no request yet this month', () => {
    const balances = [{ personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 }];
    const out = holidayReminderCandidates({ balances, requests: [], today: new Date(Y, 4, 10) }); // May
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ personId: 'p1', loc: '3708', year: Y, month: 5, label: 'Memorial Day' });
  });

  it('excludes someone with zero available holiday days (already fully used/exhausted)', () => {
    const balances = [{ personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 3, carriedInDays: 0, adjustedDays: 0 }];
    const out = holidayReminderCandidates({ balances, requests: [], today: new Date(Y, 4, 10) });
    expect(out).toEqual([]);
  });

  it('excludes someone who already has a pending/approved holiday request this month', () => {
    const balances = [{ personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 }];
    const requests = [{ personId: 'p1', bucket: 'holiday', status: 'approved', startDate: '2026-05-04', endDate: '2026-05-04' }];
    const out = holidayReminderCandidates({ balances, requests, today: new Date(Y, 4, 10) });
    expect(out).toEqual([]);
  });

  it('ignores a balance for a different year or a different bucket', () => {
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'holiday', year: Y - 1, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 },
      { personId: 'p2', loc: '3708', bucket: 'vacation', year: Y, grantedDays: 10, usedDays: 0, carriedInDays: 0, adjustedDays: 0 },
    ];
    const out = holidayReminderCandidates({ balances, requests: [], today: new Date(Y, 4, 10) });
    expect(out).toEqual([]);
  });

  it('never returns the same person twice', () => {
    const balances = [
      { personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 },
      { personId: 'p1', loc: '3708', bucket: 'holiday', year: Y, grantedDays: 3, usedDays: 0, carriedInDays: 0, adjustedDays: 0 },
    ];
    const out = holidayReminderCandidates({ balances, requests: [], today: new Date(Y, 4, 10) });
    expect(out).toHaveLength(1);
  });
});
