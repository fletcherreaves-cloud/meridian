// @ts-nocheck
// Owner, 2026-12-20: the FY2027 Balances Report showed three people "at risk of forfeiture" in
// December 2026, before that year had even started. Unused days only count as at risk while their
// year is the current one and it is October or later.
import { describe, it, expect } from 'vitest';
import { timeOffUtilizationReport, forfeitWarningOpen, FORFEIT_WARNING_FROM_MONTH } from '../engine/time-off.js';

const bal = (year) => [
  { personId: 'a', loc: '3708', bucket: 'vacation', year, grantedDays: 15, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
  { personId: 'a', loc: '3708', bucket: 'pto', year, grantedDays: 5, carriedInDays: 0, adjustedDays: 0, usedDays: 0 },
];
const run = (year, asOf) => timeOffUtilizationReport({ balances: bal(year), policies: { carryoverRule: 'use_it_or_lose_it' }, year, asOf });

describe('forfeiture warnings follow the calendar', () => {
  it('a future year (FY2027 viewed in Dec 2026) has nobody at risk', () => {
    expect(run(2027, new Date(2026, 11, 20)).atRiskCount).toBe(0);
  });
  it('early in the current year nobody is at risk yet', () => {
    expect(run(2027, new Date(2027, 2, 1)).atRiskCount).toBe(0);
    expect(run(2027, new Date(2027, FORFEIT_WARNING_FROM_MONTH - 2, 28)).atRiskCount).toBe(0);
  });
  it('from October of the current year, unused days are at risk', () => {
    const r = run(2027, new Date(2027, FORFEIT_WARNING_FROM_MONTH - 1, 1));
    expect(r.atRiskCount).toBe(1);
    expect(r.atRisk[0].atRiskDays).toBe(20);
  });
  it('a past year shows no risk (it already reset)', () => {
    expect(run(2027, new Date(2028, 1, 1)).atRiskCount).toBe(0);
  });
  it('forfeitWarningOpen handles bad input', () => {
    expect(forfeitWarningOpen(2027, 'not a date')).toBe(false);
  });
});
