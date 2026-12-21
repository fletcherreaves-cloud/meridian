// @ts-nocheck
// Richer Time Off email/bell text (owner, 2026-12-21: "offer more info such as balances and time off history or at
// least current history"; "change the header for Time Off only people to say Time Off instead of Meridian").
import { describe, it, expect } from 'vitest';
import { timeOffNoticeDetail, upcomingTimeOffFor, noticeRange } from '../engine/time-off.js';
import { buildEmailContent, emailFromName } from '../../supabase/functions/send-push/push-targets.js';

const HOURS = { displayUnit: 'days', unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } } };

describe('timeOffNoticeDetail', () => {
  it('request: who and store, type and amount, balance now and if approved, other time off, note', () => {
    const t = timeOffNoticeDetail({ mode: 'request', who: 'Pat Test', storeLabel: 'Test Store', bucket: 'pto',
      startDate: '2027-01-21', endDate: '2027-01-21', days: 1, balanceNow: 3, balanceAfter: 2, policies: HOURS,
      others: [{ bucket: 'vacation', startDate: '2027-03-01', endDate: '2027-03-05', status: 'approved' }], note: 'Family trip' });
    const lines = t.split('\n');
    expect(lines[0]).toBe('Pat Test · Test Store');
    expect(lines[1]).toMatch(/^PTO: Jan 21, 2027 \(8(\.0)? hrs\)$/);
    expect(lines[2]).toMatch(/^PTO balance: 24\.0 hrs now, 16\.0 hrs if approved$/);
    expect(lines[3]).toBe('Also on file: Vacation Mar 1 – Mar 5, 2027 (approved)');
    expect(lines[4]).toBe('Note: Family trip');
  });
  it('request with nothing else on file says so', () => {
    const t = timeOffNoticeDetail({ mode: 'request', who: 'A', bucket: 'vacation', startDate: '2027-02-01', endDate: '2027-02-02', days: 2, balanceNow: 10, balanceAfter: 8, others: [] });
    expect(t).toContain('No other time off on file.');
    expect(t).toContain('Vacation balance: 10.0 days now, 8.0 days if approved');
  });
  it('decision: type, dates, amount, what is left and the comment; no requester line', () => {
    const t = timeOffNoticeDetail({ mode: 'decision', who: 'ignored', bucket: 'pto', startDate: '2027-01-21', endDate: '2027-01-21', days: 1, balanceAfter: 2, policies: HOURS, comment: 'Enjoy' });
    expect(t.split('\n')).toEqual([expect.stringMatching(/^PTO: Jan 21, 2027/), 'PTO left: 16.0 hrs', 'Comment: Enjoy']);
  });
  it('unpaid shows no balance line', () => {
    const t = timeOffNoticeDetail({ mode: 'request', who: 'A', bucket: 'unpaid', startDate: '2027-02-01', endDate: '2027-02-01', days: 1, balanceNow: 5, balanceAfter: 4 });
    expect(t).not.toMatch(/balance/);
  });
});

describe('upcomingTimeOffFor', () => {
  const reqs = [
    { id: 'a', personId: 'p', bucket: 'pto', startDate: '2026-12-01', endDate: '2026-12-02', status: 'approved' },
    { id: 'b', personId: 'p', bucket: 'vacation', startDate: '2027-03-01', endDate: '2027-03-05', status: 'pending' },
    { id: 'c', personId: 'p', bucket: 'pto', startDate: '2027-02-01', endDate: '2027-02-01', status: 'denied' },
    { id: 'd', personId: 'q', bucket: 'pto', startDate: '2027-02-01', endDate: '2027-02-01', status: 'approved' },
    { id: 'e', personId: 'p', bucket: 'pto', startDate: '2027-01-21', endDate: '2027-01-21', status: 'pending' },
  ];
  it('keeps this person\'s current and future pending/approved time off, soonest first, minus the request itself', () => {
    expect(upcomingTimeOffFor(reqs, 'p', { today: '2026-12-21', excludeId: 'e' }).map(r => r.id)).toEqual(['b']);
    expect(upcomingTimeOffFor(reqs, 'p', { today: '2026-12-21' }).map(r => r.id)).toEqual(['e', 'b']);
  });
  it('noticeRange formats a span in one year compactly', () => {
    expect(noticeRange('2027-03-01', '2027-03-05')).toBe('Mar 1 – Mar 5, 2027');
    expect(noticeRange('2026-12-30', '2027-01-02')).toBe('Dec 30, 2026 – Jan 2, 2027');
  });
});

describe('send-push email for Time Off', () => {
  const row = { type: 'time_off', title: 'New time off request to review', detail: 'Pat Test · Test Store\nPTO: Jan 21, 2027', link: 'time-off', payload: { requestId: 'r1' } };
  it('comes from "Time Off", links "Open Time Off" straight to the request, one detail line per line', () => {
    expect(emailFromName(row)).toBe('Time Off');
    expect(emailFromName({ type: 'movers' })).toBe('Meridian');
    const { subject, html } = buildEmailContent(row, 'https://app.test');
    expect(subject).toBe('New time off request to review');
    expect(html).toContain('Pat Test · Test Store<br>PTO: Jan 21, 2027');
    expect(html).toContain('>Open Time Off</a>');
    expect(html).toContain('href="https://app.test/?panel=time-off&req=r1"');
  });
  it('still escapes detail text', () => {
    const { html } = buildEmailContent({ ...row, detail: 'Note: <b>x</b>' }, 'https://app.test');
    expect(html).toContain('Note: &lt;b&gt;x&lt;/b&gt;');
  });
});
