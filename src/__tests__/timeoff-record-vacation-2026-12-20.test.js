// @vitest-environment happy-dom
// @ts-nocheck
// Record Vacation (owner ask, 2026-12-20): vacation is admin-entered only, so an admin needs one
// screen to look a person up, see what they have left, enter First day / Last day and save, with
// the days taken off their balance. Renders the REAL AdminRecordVacationTab against the REAL
// src/lib/supabase.js, which runs against the in-memory Time Off backend (balance trigger
// modelled), so the save wiring itself is under test: remove the submit/approve calls and the
// "records Mar 1-5" test fails.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import { timeOffCurrentYear, vacationDaysForRange, daysRequested, foldName, nameMatches } from '../engine/time-off.js';

const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const Y = timeOffCurrentYear();
const h = React.createElement;
let lib, view;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => '2026-12-20T15:00:00.000Z' });
  lib = await import('../lib/supabase.js');
  view = await import('../views/time-off.js');
});
afterAll(() => { vi.unstubAllEnvs(); });

const roster = [
  { key: 'p-a', personId: 'p-a', name: 'Test Person A', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p-b', personId: 'p-b', name: 'Test Person B', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p-gone', personId: 'p-gone', name: 'Test Person Gone', role: 'gm', loc: '3708', provenance: 'both' },
  { key: 'p-u', personId: 'p-u', name: 'Tëst Zükarr Ümlaut', role: 'area_supervisor', loc: null, provenance: 'both' },
];
const pendingInvites = [{ email: 'staged.only@example.test', name: 'Test Person Staged', status: 'staged', loc: '3708', role: 'manager' }];
const accountStatus = [{ personId: 'p-gone', status: 'deactivated' }];
const balRow = (personId, granted, used = 0) => ({ person_id: personId, loc: '3708', bucket: 'vacation', year: Y, granted_days: granted, carried_in_days: 0, used_days: used, adjusted_days: 0, grant_source: 'manual' });
const reqRow = (id, start, end, days, status = 'approved') => ({ id, person_id: 'p-a', loc: '3708', bucket: 'vacation', status, start_date: start, end_date: end, days_requested: days, paid: true, current_step: 1, created_at: '2026-12-01T00:00:00Z' });

function seed({ balances = [balRow('p-a', 12)], requests = [] } = {}) {
  H.backend.reset({ time_off_balances: balances, time_off_requests: requests, time_off_audit_log: [] });
  H.backend.setUid('admin-1');
}
const rows = t => H.backend.table(t);

// The shell's job (TimeOffPanel.loadAll) in miniature: load balances + requests, reload on onChanged.
function Harness() {
  const [data, setData] = React.useState(null);
  const load = React.useCallback(async () => {
    const [balances, requests] = await Promise.all([lib.loadTimeOffBalances({ year: Y }), lib.loadTimeOffRequests({})]);
    setData({ balances, requests });
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!data) return null;
  return h(view.AdminRecordVacationTab, { roster, pendingInvites, profiles: [], accountStatus, balances: data.balances, requests: data.requests,
    policies: null, me: { id: 'admin-1', name: 'Test Admin' }, isTimeOffAdmin: true, onChanged: load });
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(h(Harness)); });
  await settle();
  return container;
}
const q = (c, sel) => c.querySelector(sel);
async function type(el, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = async el => { await act(async () => { el.click(); }); await settle(); };
const stat = (c, label) => q(c, `[data-rv-stat="${label}"] [data-rv-value]`)?.textContent;
async function pick(c, text, personId) {
  await type(q(c, '[data-rv-search]'), text);
  await click(q(c, `[data-rv-result="${personId}"]`));
}
async function enterDates(c, start, end) {
  await type(q(c, '[data-rv-start]'), start);
  await type(q(c, '[data-rv-end]'), end);
}

beforeEach(() => { seed(); document.body.innerHTML = ''; });

describe('vacationDaysForRange: 5 days per full week, counted by length not weekday', () => {
  const range = (n) => { const s = Date.UTC(2027, 2, 1); return [new Date(s).toISOString().slice(0, 10), new Date(s + (n - 1) * 86400000).toISOString().slice(0, 10)]; };
  it.each([[1, 1], [3, 3], [5, 5], [6, 5], [7, 5], [10, 8], [14, 10]])('%i calendar days -> %i vacation days', (n, want) => {
    expect(vacationDaysForRange(...range(n))).toBe(want);
  });
  it('a weekend is not zero (crew work weekends)', () => {
    expect(vacationDaysForRange('2027-03-06', '2027-03-07')).toBe(2); // Sat-Sun
  });
  it('is 0 for a missing or backwards range, and leaves daysRequested alone', () => {
    expect(vacationDaysForRange('', '2027-03-05')).toBe(0);
    expect(vacationDaysForRange('2027-03-05', '2027-03-01')).toBe(0);
    expect(daysRequested('2027-03-01', '2027-03-07')).toBe(7);
  });
});

describe('foldName / nameMatches: one accent-blind name search for every Time Off search box', () => {
  it('folds accents and case', () => {
    expect(foldName('Zükarr')).toBe('zukarr');
    expect(foldName('José Ñúñez')).toBe('jose nunez');
    expect(foldName(null)).toBe('');
  });
  it('matches either spelling, part of a name, and extra spaces; an empty search matches everyone', () => {
    expect(nameMatches('ZüKarr Example', 'zukarr')).toBe(true);
    expect(nameMatches('Zukarr Example', 'Zük')).toBe(true);
    expect(nameMatches('Ana  María', 'ana maria')).toBe(true);
    expect(nameMatches('Someone Else', 'zukarr')).toBe(false);
    expect(nameMatches(undefined, 'a')).toBe(false);
    expect(nameMatches('Anyone', '  ')).toBe(true);
  });
});

describe('Record Vacation: look up a person', () => {
  it('type-ahead finds the person by part of their name and shows store and title', async () => {
    const c = await mount();
    await type(q(c, '[data-rv-search]'), 'person a');
    const results = [...c.querySelectorAll('[data-rv-result]')];
    expect(results.map(r => r.getAttribute('data-rv-result'))).toEqual(['p-a']);
    expect(results[0].textContent).toContain('Test Person A');
    expect(results[0].textContent).toMatch(/General Manager/);
  });

  it('ignores accents: "zukarr" finds Zükarr, and the accented spelling still works (owner, 2026-12-20)', async () => {
    const c = await mount();
    for (const typed of ['zukarr', 'Zukarr', 'Zükarr', 'umlaut']) {
      await type(q(c, '[data-rv-search]'), typed);
      const ids = [...c.querySelectorAll('[data-rv-result]')].map(r => r.getAttribute('data-rv-result'));
      expect(ids, typed).toEqual(['p-u']);
    }
  });
  it('leaves out deactivated people and staged invites with no account', async () => {
    const c = await mount();
    await type(q(c, '[data-rv-search]'), 'test person');
    const ids = [...c.querySelectorAll('[data-rv-result]')].map(r => r.getAttribute('data-rv-result'));
    expect(ids).toEqual(['p-a', 'p-b']);
    expect(c.textContent).not.toContain('Test Person Gone');
    expect(c.textContent).not.toContain('Test Person Staged');
  });

  it('shows the days left for the year, labelled Remaining', async () => {
    seed({ balances: [balRow('p-a', 12, 2)] });
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    expect(stat(c, 'Remaining')).toBe('10.0 days');
    expect(stat(c, 'Granted')).toBe('12.0 days');
    expect(stat(c, 'Taken')).toBe('2.0 days');
    expect(stat(c, 'Scheduled')).toBe('0.0 days');
    expect(q(c, '[data-rv-stat="Available"]')).toBeNull();
  });

  it('defaults the year to the Time Off current year', async () => {
    const c = await mount();
    expect(Number(q(c, '[data-rv-year]').value)).toBe(Y);
  });
});

describe('Record Vacation: balance preview before saving (owner, 2026-12-20)', () => {
  it('shows what Remaining and Scheduled become once the dates are in, then clears with the form', async () => {
    seed({ balances: [balRow('p-a', 15)] });
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    expect(q(c, '[data-rv-after]')).toBeNull();
    await enterDates(c, `${Y}-01-18`, `${Y}-01-28`); // 11 calendar days -> 9 vacation days
    expect(q(c, '[data-rv-after="Remaining"]').textContent).toContain('6.0 days');
    expect(q(c, '[data-rv-after="Remaining"]').textContent).toContain('9.0 days) after you record');
    // Jan 18-28 of next year is in the future, so it previews as Scheduled, not Taken (owner, 2026-12-21).
    expect(q(c, '[data-rv-after="Scheduled"]').textContent).toContain('9.0 days');
    expect(q(c, '[data-rv-after="Taken"]')).toBeNull();
    expect(q(c, '[data-rv-after="Granted"]')).toBeNull();
    // The real numbers are unchanged until Record vacation.
    expect(stat(c, 'Remaining')).toBe('15.0 days');
    expect(rows('time_off_requests')).toHaveLength(0);
    await type(q(c, '[data-rv-end]'), '');
    expect(q(c, '[data-rv-after]')).toBeNull();
  });
});

describe('Record Vacation: entering the dates and saving', () => {
  it('fills Days from the dates and words the confirmation with "Remaining after:"', async () => {
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-05`);
    expect(q(c, '[data-rv-days]').value).toBe('5');
    expect(c.textContent).toContain('Counts 5 days per full week. Change it if needed.');
    expect(q(c, '[data-rv-confirm]').textContent)
      .toBe(`This will record 5 days of vacation for Test Person A, Mar 1 – Mar 5, ${Y}. Remaining after: 7 days.`);
  });

  it('records Mar 1-5 as ONE approved vacation entry of 5 days and takes 5 days off the balance', async () => {
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-05`);
    await click(q(c, '[data-rv-record]'));
    const reqs = rows('time_off_requests');
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ person_id: 'p-a', bucket: 'vacation', status: 'approved', start_date: `${Y}-03-01`, end_date: `${Y}-03-05`, note: 'Recorded by Test Admin' });
    expect(Number(reqs[0].days_requested)).toBe(5);
    expect(Number(rows('time_off_balances')[0].used_days)).toBe(5);
    expect(rows('time_off_audit_log').map(r => r.action)).toEqual(expect.arrayContaining(['request.submit', 'request.approve']));
    // Refreshed: the new balance shows, the entry is listed, and a green Saved confirmation.
    expect(stat(c, 'Remaining')).toBe('7.0 days');
    expect(q(c, '[data-rv-msg="good"]').textContent).toMatch(/^Saved\./);
    expect(q(c, `[data-rv-entry="${reqs[0].id}"]`).textContent).toContain('Approved');
  });

  it('records a full week, Mar 1-7, as 5 days', async () => {
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-07`);
    expect(q(c, '[data-rv-days]').value).toBe('5');
    await click(q(c, '[data-rv-record]'));
    const reqs = rows('time_off_requests');
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ status: 'approved', start_date: `${Y}-03-01`, end_date: `${Y}-03-07` });
    expect(Number(reqs[0].days_requested)).toBe(5);
    expect(Number(rows('time_off_balances')[0].used_days)).toBe(5);
  });

  it('the admin can type over Days', async () => {
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-05`);
    await type(q(c, '[data-rv-days]'), '4.5');
    await click(q(c, '[data-rv-record]'));
    expect(Number(rows('time_off_requests')[0].days_requested)).toBe(4.5);
    expect(Number(rows('time_off_balances')[0].used_days)).toBe(4.5);
  });

  it('an entry over the remaining days is blocked, with a plain message to add days first', async () => {
    seed({ balances: [balRow('p-a', 3)] });
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-05`);
    expect(q(c, '[data-rv-over]').textContent)
      .toBe('Test Person A has only 3 vacation days remaining. To record more, add days with Adjust on the Users tab first.');
    expect(q(c, '[data-rv-record]').disabled).toBe(true);
    expect(q(c, '[data-rv-anyway]')).toBeNull();
    await click(q(c, '[data-rv-record]'));
    expect(rows('time_off_requests')).toHaveLength(0);
    expect(Number(rows('time_off_balances')[0].used_days)).toBe(0);
    // Exactly the remaining days is fine.
    await type(q(c, '[data-rv-days]'), '3');
    expect(q(c, '[data-rv-over]')).toBeNull();
    expect(q(c, '[data-rv-record]').disabled).toBe(false);
  });

  it('warns when the dates overlap vacation already on record', async () => {
    seed({ balances: [balRow('p-a', 12, 3)], requests: [reqRow('r-old', `${Y}-03-04`, `${Y}-03-06`, 3)] });
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-01`, `${Y}-03-05`);
    expect(q(c, '[data-rv-overlap]').textContent).toMatch(/overlaps these dates/);
  });

  it('refuses a Last day before the First day, or dates outside the selected year', async () => {
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    await enterDates(c, `${Y}-03-05`, `${Y}-03-01`);
    expect(q(c, '[data-rv-problem]').textContent).toMatch(/First day must be on or before Last day/);
    expect(q(c, '[data-rv-record]').disabled).toBe(true);
    await enterDates(c, `${Y + 1}-01-02`, `${Y + 1}-01-03`);
    expect(q(c, '[data-rv-problem]').textContent).toMatch(new RegExp(`Both days must be in ${Y}`));
  });
});

describe('Record Vacation: Remove', () => {
  it('Remove cancels the entry after an in-page confirm and gives the days back', async () => {
    seed({ balances: [balRow('p-a', 12, 5)], requests: [reqRow('r-1', `${Y}-03-01`, `${Y}-03-05`, 5)] });
    const confirmSpy = vi.fn(() => true);
    const prevConfirm = window.confirm;
    window.confirm = confirmSpy;
    const c = await mount();
    await pick(c, 'Person A', 'p-a');
    expect(stat(c, 'Remaining')).toBe('7.0 days');
    await click(q(c, '[data-rv-remove="r-1"]'));
    expect(rows('time_off_requests')[0].status).toBe('approved');
    expect(q(c, '[data-rv-remove-confirm="r-1"]')).toBeTruthy();
    await click(q(c, '[data-rv-remove-yes="r-1"]'));
    expect(rows('time_off_requests')[0].status).toBe('cancelled');
    expect(Number(rows('time_off_balances')[0].used_days)).toBe(0);
    expect(stat(c, 'Remaining')).toBe('12.0 days');
    expect(confirmSpy).not.toHaveBeenCalled();
    window.confirm = prevConfirm;
  });
});

describe('Record Vacation: who sees the tab', () => {
  it('is an admin tab, next to Users, and hidden from non-admins', () => {
    const adminIds = view.visibleTimeOffTabs({ isAdmin: true, iOversee: false }).map(t => t.id);
    expect(adminIds.indexOf('record-vacation')).toBe(adminIds.indexOf('users') + 1);
    expect(view.visibleTimeOffTabs({ isAdmin: false, iOversee: true }).map(t => t.id)).not.toContain('record-vacation');
  });
});
