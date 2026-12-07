// @ts-nocheck
// Time Off auto grant-calculation engine (owner ask 2026-12-06) -- src/engine/time-off-grants.js.
// Pure-logic tests only; no Supabase I/O here, same split as time-off-engine.test.js.
import { describe, it, expect } from 'vitest';
import { computeAutoGrantEntitlement, autoGrantForRosterRow, eligibilityAnchorDate, GRANT_TABLE_BY_JOB_CODE, VACATION_DAYS_PER_WEEK } from '../engine/time-off-grants.js';

describe('computeAutoGrantEntitlement', () => {
  it('an unmapped job code returns matched:false and zero entitlement, never a guess', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00650', hireDate: '2020-01-01', asOfYear: 2026 });
    expect(out.matched).toBe(false);
    expect(out.reason).toBe('unmapped_job_code');
    expect(out.eligible).toBe(false);
    expect(out.usedFallback).toBe(false);
    expect(out.vacationDays).toBe(0);
    expect(out.ptoDaysPerYear).toBe(0);
  });

  // Org-wide fallback (owner report, live, 2026-12-07: the Grant & Carryover screen's flat
  // vacation/PTO numbers were discovered to be fully inert -- read by nothing -- so this is what
  // makes them actually do something: the ONE default for a job title the benefit guide doesn't
  // cover, never for a known title that's just missing a hire date or not yet eligible.
  it('an unmapped job code WITH a fallback becomes eligible using the fallback numbers, marked usedFallback', () => {
    const out = computeAutoGrantEntitlement({
      jobTitleCode: '00650', hireDate: '2020-01-01', asOfYear: 2026,
      fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 2 },
    });
    expect(out.matched).toBe(false);
    expect(out.reason).toBe('unmapped_job_code');
    expect(out.eligible).toBe(true);
    expect(out.usedFallback).toBe(true);
    expect(out.vacationDays).toBe(10);
    expect(out.ptoDaysPerYear).toBe(2);
  });

  it('a fallback of all zeros/blank never fakes eligibility', () => {
    const out = computeAutoGrantEntitlement({
      jobTitleCode: '00650', hireDate: '2020-01-01', asOfYear: 2026,
      fallback: { vacationDaysPerYear: 0, ptoDaysPerYear: null },
    });
    expect(out.eligible).toBe(false);
    expect(out.usedFallback).toBe(false);
  });

  it('a fallback is never applied to a MATCHED title just missing a hire date or not yet eligible -- those stay their own real answer', () => {
    const noHire = computeAutoGrantEntitlement({
      jobTitleCode: '00647', hireDate: null, asOfYear: 2026, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 2 },
    });
    expect(noHire.eligible).toBe(false);
    expect(noHire.reason).toBe('no_hire_date');
    expect(noHire.usedFallback).toBe(false);

    const notYet = computeAutoGrantEntitlement({
      jobTitleCode: '00647', hireDate: '2026-06-01', asOfYear: 2026, fallback: { vacationDaysPerYear: 10, ptoDaysPerYear: 2 },
    });
    expect(notYet.eligible).toBe(false);
    expect(notYet.reason).toBe('not_yet_eligible');
    expect(notYet.usedFallback).toBe(false);
  });

  it('a real tiered match never carries usedFallback, even when a fallback is passed', () => {
    const out = computeAutoGrantEntitlement({
      jobTitleCode: '00647', hireDate: '2020-01-01', asOfYear: 2026, fallback: { vacationDaysPerYear: 99, ptoDaysPerYear: 99 },
    });
    expect(out.eligible).toBe(true);
    expect(out.usedFallback).toBe(false);
    expect(out.vacationDays).toBe(VACATION_DAYS_PER_WEEK); // the real 1-week tier, not the fallback
  });

  it('a matched code with no hire date is matched but not eligible (missing data, not a real 0)', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: null, asOfYear: 2026 });
    expect(out.matched).toBe(true);
    expect(out.eligible).toBe(false);
    expect(out.reason).toBe('no_hire_date');
  });

  it('hired/promoted 2024-03-01, as-of 2024 -- not yet eligible (same year as hire), zero entitlement, not a fraction', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2024-03-01', asOfYear: 2024 });
    expect(out.matched).toBe(true);
    expect(out.eligible).toBe(false);
    expect(out.vacationDays).toBe(0);
    expect(out.ptoDaysPerYear).toBe(0);
  });

  it('hired/promoted 2024-03-01 -- full bank on 1/1/2025 per the manual\'s own example (no proration for the hire month)', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2024-03-01', asOfYear: 2025 });
    expect(out.eligible).toBe(true);
    expect(out.yearsOfService).toBe(1);
    expect(out.vacationWeeks).toBe(1);
    expect(out.vacationDays).toBe(1 * VACATION_DAYS_PER_WEEK);
    expect(out.ptoDaysPerYear).toBe(2);
  });

  it('hired January vs December of the same year both get the identical full allotment the following Jan 1 -- no month-of-hire proration', () => {
    const jan = computeAutoGrantEntitlement({ jobTitleCode: '10001', hireDate: '2024-01-05', asOfYear: 2025 });
    const dec = computeAutoGrantEntitlement({ jobTitleCode: '10001', hireDate: '2024-12-28', asOfYear: 2025 });
    expect(jan.vacationDays).toBe(dec.vacationDays);
    expect(jan.ptoDaysPerYear).toBe(dec.ptoDaysPerYear);
    expect(jan.vacationDays).toBe(1 * VACATION_DAYS_PER_WEEK);
  });

  it('Hourly Assistant/Dept Manager (10001/10002) -- 1 week vacation after 1yr, 3 PTO, no 5yr tier (flat)', () => {
    const y1 = computeAutoGrantEntitlement({ jobTitleCode: '10001', hireDate: '2020-06-01', asOfYear: 2021 });
    const y10 = computeAutoGrantEntitlement({ jobTitleCode: '10002', hireDate: '2010-06-01', asOfYear: 2026 });
    expect(y1.vacationWeeks).toBe(1);
    expect(y1.ptoDaysPerYear).toBe(3);
    expect(y10.vacationWeeks).toBe(1); // still 1 week -- this code has no 5-year tier
    expect(y10.ptoDaysPerYear).toBe(3);
  });

  it('Salaried Assistant Manager (845/846/847) -- 1 week after 1yr, 2 weeks after 5yrs, 3 PTO', () => {
    const y1 = computeAutoGrantEntitlement({ jobTitleCode: '00846', hireDate: '2024-01-01', asOfYear: 2025 });
    const y4 = computeAutoGrantEntitlement({ jobTitleCode: '00846', hireDate: '2020-01-01', asOfYear: 2024 });
    const y5 = computeAutoGrantEntitlement({ jobTitleCode: '00846', hireDate: '2019-01-01', asOfYear: 2024 });
    const y10 = computeAutoGrantEntitlement({ jobTitleCode: '00845', hireDate: '2014-01-01', asOfYear: 2026 });
    expect(y1.vacationWeeks).toBe(1);
    expect(y4.vacationWeeks).toBe(1);
    expect(y5.vacationWeeks).toBe(2); // yearsOfService===5 crosses the 5yr tier
    expect(y10.vacationWeeks).toBe(2);
    expect(y1.ptoDaysPerYear).toBe(3);
  });

  it('GM / Area Supervisor Dept 30 (045/541/641) -- 2 weeks annually (flat), 5 PTO', () => {
    const out = computeAutoGrantEntitlement({ jobTitleCode: '00641', hireDate: '2023-07-15', asOfYear: 2025 });
    expect(out.vacationWeeks).toBe(2);
    expect(out.vacationDays).toBe(2 * VACATION_DAYS_PER_WEEK);
    expect(out.ptoDaysPerYear).toBe(5);
    // Flat -- no higher tier even decades out.
    const later = computeAutoGrantEntitlement({ jobTitleCode: '00045', hireDate: '1999-01-01', asOfYear: 2026 });
    expect(later.vacationWeeks).toBe(2);
  });

  it('three JTCs (845, 847, 541) are flagged unconfirmedLive -- not independently measured against production', () => {
    expect(GRANT_TABLE_BY_JOB_CODE['00845'].unconfirmedLive).toBe(true);
    expect(GRANT_TABLE_BY_JOB_CODE['00847'].unconfirmedLive).toBe(true);
    expect(GRANT_TABLE_BY_JOB_CODE['00541'].unconfirmedLive).toBe(true);
    // The other six are real, live-confirmed codes -- no flag.
    for (const code of ['00647', '10001', '10002', '00846', '00045', '00641']) {
      expect(GRANT_TABLE_BY_JOB_CODE[code].unconfirmedLive).toBeUndefined();
    }
  });

  it('a Date object or a full ISO timestamp for hireDate resolves to the same year as a plain YYYY-MM-DD string', () => {
    const a = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: '2024-03-01', asOfYear: 2025 });
    const b = computeAutoGrantEntitlement({ jobTitleCode: '00647', hireDate: new Date('2024-03-01T00:00:00Z'), asOfYear: 2025 });
    expect(a.vacationDays).toBe(b.vacationDays);
  });
});

describe('autoGrantForRosterRow', () => {
  it('resolves hireDate by lifelenzPersonKey first, falling back to personKey', () => {
    const row = { jobTitleCode: '00647', lifelenzPersonKey: 'geid-1', personKey: 'geid-1' };
    const map = new Map([['geid-1', '2023-01-01']]);
    const out = autoGrantForRosterRow(row, { hireDateByKey: map, asOfYear: 2025 });
    expect(out.matched).toBe(true);
    expect(out.hireDate).toBe('2023-01-01');
    expect(out.vacationWeeks).toBe(1);
  });

  it('a row whose key is not in the hire-date map (e.g. RLS blocked the read) degrades to eligible:false, never a crash', () => {
    const row = { jobTitleCode: '00647', lifelenzPersonKey: 'geid-404', personKey: 'geid-404' };
    const out = autoGrantForRosterRow(row, { hireDateByKey: new Map(), asOfYear: 2025 });
    expect(out.matched).toBe(true); // the job code IS recognized
    expect(out.eligible).toBe(false);
    expect(out.reason).toBe('no_hire_date');
    expect(out.hireDate).toBe(null);
  });

  it('a plain object map also works (not Map-only)', () => {
    const row = { jobTitleCode: '10001', personKey: 'p1' };
    const out = autoGrantForRosterRow(row, { hireDateByKey: { p1: '2020-01-01' }, asOfYear: 2026 });
    expect(out.matched).toBe(true);
    expect(out.vacationWeeks).toBe(1);
  });

  it('a null row never throws', () => {
    expect(autoGrantForRosterRow(null)).toMatchObject({ matched: false, hireDate: null });
  });

  it('passes `fallback` through to computeAutoGrantEntitlement for an unmapped job code', () => {
    const row = { jobTitleCode: '00999', personKey: 'p1' };
    const out = autoGrantForRosterRow(row, {
      hireDateByKey: { p1: '2020-01-01' }, asOfYear: 2026,
      fallback: { vacationDaysPerYear: 5, ptoDaysPerYear: 1 },
    });
    expect(out.matched).toBe(false);
    expect(out.eligible).toBe(true);
    expect(out.usedFallback).toBe(true);
    expect(out.vacationDays).toBe(5);
    expect(out.ptoDaysPerYear).toBe(1);
  });
});

describe('autoGrantForRosterRow -- profileDatesByPersonId (owner ask, 2026-12-07)', () => {
  it('prefers profiles.hire_date/job_title_code over the wage-gated hireDateByKey/row.jobTitleCode', () => {
    const row = { personId: 'u1', jobTitleCode: '00650', lifelenzPersonKey: 'geid-1', personKey: 'geid-1' };
    const out = autoGrantForRosterRow(row, {
      hireDateByKey: new Map([['geid-1', '2010-01-01']]), asOfYear: 2026,
      profileDatesByPersonId: new Map([['u1', { hireDate: '2024-01-01', jobTitleCode: '00647', jobTitleStartedAt: null }]]),
    });
    expect(out.matched).toBe(true); // 00647, not the unmapped 00650 from row/hireDateByKey
    expect(out.hireDate).toBe('2024-01-01');
  });

  it('prefers jobTitleStartedAt (the promotion-date signal) over hire_date when both are on the profile', () => {
    const row = { personId: 'u1', jobTitleCode: '00647', personKey: 'geid-1' };
    const out = autoGrantForRosterRow(row, {
      asOfYear: 2026,
      profileDatesByPersonId: { u1: { hireDate: '2018-01-01', jobTitleCode: '00647', jobTitleStartedAt: '2024-06-01' } },
    });
    expect(out.hireDate).toBe('2024-06-01');
    expect(out.yearsOfService).toBe(2); // 2026-2024, not 2026-2018
  });

  it('a row with no matching profile entry falls back to the old hireDateByKey/row.jobTitleCode behavior unchanged', () => {
    const row = { personId: 'u1', jobTitleCode: '00647', personKey: 'geid-1' };
    const out = autoGrantForRosterRow(row, { hireDateByKey: new Map([['geid-1', '2020-01-01']]), asOfYear: 2026, profileDatesByPersonId: new Map() });
    expect(out.hireDate).toBe('2020-01-01');
  });

  it('omitting profileDatesByPersonId entirely behaves exactly as before (backward compatible)', () => {
    const row = { jobTitleCode: '00647', personKey: 'geid-1' };
    const out = autoGrantForRosterRow(row, { hireDateByKey: new Map([['geid-1', '2020-01-01']]), asOfYear: 2026 });
    expect(out.hireDate).toBe('2020-01-01');
  });
});

describe('eligibilityAnchorDate -- hire date OR promotion date, per the manual\'s own wording', () => {
  it('prefers jobTitleStartedAt (the promotion-date signal) when present', () => {
    expect(eligibilityAnchorDate({ hireDate: '2018-01-01', jobTitleStartedAt: '2024-06-01' })).toBe('2024-06-01');
  });
  it('falls back to hireDate when no job-title-change has ever been observed', () => {
    expect(eligibilityAnchorDate({ hireDate: '2018-01-01', jobTitleStartedAt: null })).toBe('2018-01-01');
  });
  it('returns null when neither is known -- never a guessed date', () => {
    expect(eligibilityAnchorDate({})).toBe(null);
    expect(eligibilityAnchorDate()).toBe(null);
  });
});
