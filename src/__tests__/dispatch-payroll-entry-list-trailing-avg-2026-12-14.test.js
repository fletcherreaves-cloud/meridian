// @ts-nocheck
// Payroll Entry List wiring (owner ask, 2026-12-14) -- payrollManualEntryListCsvRows (the engine
// function the on-screen AdminPayrollEntryTab and its CSV/PDF export both route through via
// src/engine/payroll-hours.js's classifyAndAverage) now substitutes a real 4-pay-period trailing
// average for HOURLY people when one is on file, and leaves SALARIED people (and hourly people
// with no average yet) on the flat admin-set conversion -- unchanged from before this dispatch.
//
// Every existing call site that omits the new options (jobTitleCodeByPersonId/payBasisOverrides/
// jobCodeTable/avgHoursPerDayByPersonId) must behave byte-identical to before -- covered by the
// first describe block below, which re-asserts dispatch-timeoff-admin-reports-r2-2026-12-13's own
// fixture and expectation verbatim.
//
// ⚠️ Updated 2026-12-14/15 (follow-on dispatch, JTC + Job Title columns) -- the header/row SHAPE
// itself changed (7 columns -> 9, 'JTC'/'Job Title' appended) by that dispatch's own explicit
// instruction ("Add JTC + Job Title ... as two new columns"), so the old byte-for-byte 7-column
// assertions below were updated to the new 9-column shape. The original intent of this file (the
// trailing-average substitution logic in columns 0-6 is unaffected by anything in that dispatch)
// is preserved -- only the column-COUNT assertions changed, and only because the real shape did.
import { describe, it, expect } from 'vitest';
import { payrollManualEntryListCsvRows } from '../engine/time-off.js';

describe('payrollManualEntryListCsvRows -- backward compatibility (no new options passed)', () => {
  it('matches pre-dispatch behavior exactly when none of the new options are supplied (plus two new blank JTC/Job Title columns)', () => {
    const list = { periodStart: '2026-12-01', periodEnd: '2026-12-14', count: 1, rows: [{ personId: 'p1', loc: '3708', bucket: 'vacation', daysRequested: 2, startDate: '2026-12-05', endDate: '2026-12-06', requestedAt: '2026-11-20T10:00:00Z' }] };
    const { rows } = payrollManualEntryListCsvRows(list, { nameOf: () => 'Alice', storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies: null });
    expect(rows[0]).toEqual(['Alice', 'Store 3708', 'vacation', '2 days', '2026-12-05', '2026-12-06', '2026-11-20', '', '']);
  });
});

describe('payrollManualEntryListCsvRows -- real trailing average wiring (owner ask, 2026-12-14)', () => {
  const list = {
    periodStart: '2026-12-01', periodEnd: '2026-12-14', count: 2,
    rows: [
      { personId: 'hourly-1', loc: '3708', bucket: 'vacation', daysRequested: 1, startDate: '2026-12-05', endDate: '2026-12-05', requestedAt: '2026-11-20T10:00:00Z' },
      { personId: 'salaried-1', loc: '3708', bucket: 'vacation', daysRequested: 1, startDate: '2026-12-06', endDate: '2026-12-06', requestedAt: '2026-11-20T10:00:00Z' },
    ],
  };
  const policies = { unitsByBucket: { vacation: { displayUnit: 'hours', hoursPerDay: 8 } } }; // org default: 8 hrs/day flat
  const jobTitleCodeByPersonId = new Map([
    ['hourly-1', '00647'],   // Certified Shift Manager -> hourly by default
    ['salaried-1', '00845'], // Salaried Assistant Manager -> salaried by default
  ]);
  const avgHoursPerDayByPersonId = new Map([
    ['hourly-1', 6.4],    // a real measured average -- NOT the flat 8
    ['salaried-1', 3.0],  // present on the map but must be IGNORED -- this person is salaried
  ]);

  it('an HOURLY employee with a real average gets it substituted, flagged "(trailing avg)"', () => {
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
    });
    const hourlyRow = rows.find(r => r[0] === 'hourly-1');
    expect(hourlyRow[3]).toBe('6.4 hrs (trailing avg)');
  });

  it('a SALARIED employee keeps the flat org-wide number, never the real average even if one happens to be on the map', () => {
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
    });
    const salariedRow = rows.find(r => r[0] === 'salaried-1');
    expect(salariedRow[3]).toBe('8.0 hrs');
    expect(salariedRow[3]).not.toContain('trailing avg');
  });

  it('an HOURLY employee with no average on file (e.g. a brand-new hire, or no geid resolved yet) keeps the flat number, unflagged', () => {
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId: new Map(), // nobody resolved yet
    });
    const hourlyRow = rows.find(r => r[0] === 'hourly-1');
    expect(hourlyRow[3]).toBe('8.0 hrs');
    expect(hourlyRow[3]).not.toContain('trailing avg');
  });

  it('a payBasisOverride wins over the tier default -- an override to salaried suppresses the real average even for an "hourly" job code', () => {
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
      payBasisOverrides: { 'hourly-1': 'salaried' },
    });
    const row = rows.find(r => r[0] === 'hourly-1');
    expect(row[3]).toBe('8.0 hrs');
  });

  it('in DAYS display mode, the override has no visible effect and is never flagged (nothing to name)', () => {
    const daysPolicies = { unitsByBucket: { vacation: { displayUnit: 'days' } } };
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies: daysPolicies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
    });
    const hourlyRow = rows.find(r => r[0] === 'hourly-1');
    expect(hourlyRow[3]).toBe('1 day');
    expect(hourlyRow[3]).not.toContain('trailing avg');
  });

  it('column count/shape is unchanged across every combination of these options (always 9 headers, JTC + Job Title trailing)', () => {
    const { headers } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
    });
    expect(headers).toEqual(['Name', 'Location', 'Type', 'Amount', 'Start', 'End', 'Requested', 'JTC', 'Job Title']);
  });

  it('JTC + Job Title (owner ask, 2026-12-14/15) resolve from the real benefit-guide mapping for both rows', () => {
    const { rows } = payrollManualEntryListCsvRows(list, {
      nameOf: id => id, storeLabelOf: l => `Store ${l}`, bucketLabelOf: b => b, policies,
      jobTitleCodeByPersonId, avgHoursPerDayByPersonId,
    });
    const hourlyRow = rows.find(r => r[0] === 'hourly-1');
    const salariedRow = rows.find(r => r[0] === 'salaried-1');
    expect(hourlyRow[7]).toBe('00647');
    expect(hourlyRow[8]).toBe('Certified Shift Manager');
    expect(salariedRow[7]).toBe('00845');
    expect(salariedRow[8]).toBe('Salaried Assistant Manager (FT/Open Availability)');
  });
});
