// @vitest-environment happy-dom
// @ts-nocheck
// Taken / Scheduled (owner, 2026-12-21): "if the vacations are preloaded, can we make it show the dates as still
// available until they are actually taken?" Answer agreed with the owner: keep the deduction at approval (so nothing
// can be double-booked) and split Used into Taken (dates arrived) and Scheduled (approved, still ahead, with dates).
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { takenScheduledSplit, timeOffBalanceDetailRows } from '../engine/time-off.js';
import { TakenScheduledLine } from '../views/time-off.js';

const bal = { personId: 'p1', bucket: 'vacation', year: 2027, grantedDays: 15, carriedInDays: 0, adjustedDays: 0, usedDays: 12 };
const req = (id, start, end, days, status = 'approved', bucket = 'vacation', personId = 'p1') => ({ id, personId, bucket, status, startDate: start, endDate: end, daysRequested: days });
const requests = [
  req('past', '2027-02-01', '2027-02-03', 3),        // already happened
  req('future', '2027-07-06', '2027-07-16', 9),      // planned
  req('pending', '2027-08-01', '2027-08-01', 1, 'pending'),
  req('other-bucket', '2027-07-20', '2027-07-20', 1, 'approved', 'pto'),
  req('other-person', '2027-07-20', '2027-07-24', 5, 'approved', 'vacation', 'p2'),
  req('other-year', '2028-01-05', '2028-01-05', 1),
];

describe('takenScheduledSplit', () => {
  it('splits Used into taken (dates arrived) and scheduled (approved, still ahead), with the scheduled dates', () => {
    const ts = takenScheduledSplit({ balance: bal, requests, asOf: '2027-03-15' });
    expect(ts).toMatchObject({ used: 12, taken: 3, scheduled: 9 });
    expect(ts.entries).toEqual([{ id: 'future', startDate: '2027-07-06', endDate: '2027-07-16', days: 9 }]);
  });
  it('a scheduled week becomes taken once its first day arrives; taken + scheduled always equals Used', () => {
    expect(takenScheduledSplit({ balance: bal, requests, asOf: '2027-07-06' })).toMatchObject({ taken: 12, scheduled: 0 });
    expect(takenScheduledSplit({ balance: bal, requests, asOf: '2027-07-05' })).toMatchObject({ taken: 3, scheduled: 9 });
  });
  it('never shows more scheduled than the balance has used (e.g. a stale list), and nothing for no balance', () => {
    expect(takenScheduledSplit({ balance: { ...bal, usedDays: 4 }, requests, asOf: '2027-01-01' })).toMatchObject({ taken: 0, scheduled: 4 });
    expect(takenScheduledSplit({ balance: null, requests, personId: 'p1', bucket: 'vacation', year: 2027 })).toMatchObject({ used: 0, taken: 0, scheduled: 0 });
  });
});

describe('TakenScheduledLine (My Time Off card, person card)', () => {
  it('reads "3.0 taken · 9.0 scheduled (dates)" and renders nothing when both are zero', async () => {
    const c = document.createElement('div'); document.body.appendChild(c);
    const root = createRoot(c);
    // The component uses today's real date; the Jul 2027 entry is in the future, so it reads as scheduled.
    await act(async () => { root.render(React.createElement('div', null,
      React.createElement(TakenScheduledLine, { balance: { ...bal, usedDays: 9 }, requests: [requests[1]] }),
      React.createElement(TakenScheduledLine, { balance: { ...bal, usedDays: 0 }, requests: [] }))); });
    const lines = c.querySelectorAll('[data-taken-scheduled]');
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toMatch(/^0\.0 taken · 9\.0 scheduled \(.+\)$/);
  });
});

describe('Balance Detail export: Taken and Scheduled columns', () => {
  const report = { byStore: [], byPerson: [{ personId: 'p1', loc: '3708', vacationGrantedRaw: 15, vacationCarriedIn: 0, vacationUsed: 12, vacationAdjusted: 0, vacationAvailable: 3,
    ptoGrantedRaw: 5, ptoCarriedIn: 0, ptoUsed: 0, ptoAdjusted: 0, ptoAvailable: 5 }] };
  it('adds the two columns when requests and year are passed', () => {
    const { headers, rows } = timeOffBalanceDetailRows(report, { requests, year: 2027, asOf: '2027-03-15' });
    expect(headers.slice(-2)).toEqual(['Taken', 'Scheduled']);
    expect(rows[0].slice(-2)).toEqual([3, 9]);
    expect(rows[1].slice(-2)).toEqual([0, 0]);
  });
  it('is unchanged when they are not passed', () => {
    const { headers } = timeOffBalanceDetailRows(report, {});
    expect(headers).not.toContain('Taken');
  });
});
