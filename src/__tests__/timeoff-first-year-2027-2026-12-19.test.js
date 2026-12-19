// @ts-nocheck
// Owner, 2026-12-19: "remember 2026 is not being used". Time Off's current-year balance views
// never show a year before 2027; from 2027 on they follow the calendar.
import { describe, it, expect } from 'vitest';
import { timeOffCurrentYear, TIME_OFF_FIRST_YEAR } from '../engine/time-off.js';

describe('timeOffCurrentYear', () => {
  it('is 2027 for any date in 2026', () => {
    expect(TIME_OFF_FIRST_YEAR).toBe(2027);
    expect(timeOffCurrentYear(new Date('2026-12-19T12:00:00'))).toBe(2027);
    expect(timeOffCurrentYear(new Date('2026-06-01T12:00:00'))).toBe(2027);
  });
  it('follows the calendar from 2027 on, December included', () => {
    expect(timeOffCurrentYear(new Date('2027-01-01T12:00:00'))).toBe(2027);
    expect(timeOffCurrentYear(new Date('2027-12-20T12:00:00'))).toBe(2027);
    expect(timeOffCurrentYear(new Date('2028-03-01T12:00:00'))).toBe(2028);
  });
});
