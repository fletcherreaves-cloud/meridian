// @vitest-environment happy-dom
// @ts-nocheck
// Record Time Off (office-staff ask via the owner, 2026-12-21): the Record Vacation screen becomes Record Time Off
// with a Vacation / PTO / Holiday choice, to catch time off someone never entered in the app or entered wrong, and
// admins can record past dates (owner: "Let all admins backdate"). Renders the REAL AdminRecordTimeOffTab against
// the REAL src/lib/supabase.js over the in-memory Time Off backend (balance trigger modelled), so what lands in
// time_off_requests is exactly what submitTimeOffRequest was called with. Revert the type choice and the PTO /
// Holiday rows come out as vacation; revert the hours conversion and 12 hrs saves as 12 days.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import { timeOffCurrentYear, recordDefaultDays, fromDisplayAmount, canBackdateTimeOff, BACKDATE_TIME_OFF_RULE } from '../engine/time-off.js';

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
afterEach(() => { vi.useRealTimers(); });

const roster = [{ key: 'p-a', personId: 'p-a', name: 'Test Person A', role: 'gm', loc: '3708', provenance: 'both' }];
const bal = (bucket, granted, used = 0) => ({ person_id: 'p-a', loc: '3708', bucket, year: Y, granted_days: granted, carried_in_days: 0, used_days: used, adjusted_days: 0, grant_source: 'manual' });
const HOURS_PTO = { displayUnit: 'days', hoursPerDay: 8, unitsByBucket: { pto: { displayUnit: 'hours', hoursPerDay: 8 } } };

function seed(balances = [bal('vacation', 12), bal('pto', 5), bal('holiday', 3)], requests = []) {
  H.backend.reset({ time_off_balances: balances, time_off_requests: requests, time_off_audit_log: [] });
  H.backend.setUid('admin-1');
}
const rows = t => H.backend.table(t);
const usedOf = bucket => Number(rows('time_off_balances').find(b => b.bucket === bucket).used_days);

function Harness({ props }) {
  const [data, setData] = React.useState(null);
  const load = React.useCallback(async () => {
    const [balances, requests] = await Promise.all([lib.loadTimeOffBalances({ year: Y }), lib.loadTimeOffRequests({})]);
    setData({ balances, requests });
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!data) return null;
  return h(view.AdminRecordTimeOffTab, { roster, pendingInvites: [], profiles: [], accountStatus: [], balances: data.balances, requests: data.requests,
    policies: null, me: { id: 'admin-1', name: 'Test Admin' }, isTimeOffAdmin: true, onChanged: load, ...props });
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function mount(props = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(h(Harness, { props })); });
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
const typePill = (c, label) => [...c.querySelectorAll('[data-rv-type] button')].find(b => b.textContent.startsWith(label));
async function pickPersonA(c) {
  await type(q(c, '[data-rv-search]'), 'person a');
  await click(q(c, '[data-rv-result="p-a"]'));
}

beforeEach(() => { seed(); document.body.innerHTML = ''; });

describe('Record Time Off: the screen and the tab are renamed', () => {
  it('reads Record Time Off, keeps the record-vacation tab id', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Record Time Off');
    expect(c.textContent).not.toContain('Record Vacation');
    const tab = view.visibleTimeOffTabs({ isAdmin: true, iOversee: false }).find(t => t.id === 'record-vacation');
    expect(tab.label).toBe('Record Time Off');
    // No person picked yet, so the pills carry no balance line.
    expect([...c.querySelectorAll('[data-rv-type] button')].map(b => b.textContent)).toEqual(['Vacation', 'PTO', 'Holiday']);
  });
});

describe('Record Time Off: the type choice drives the balance and the save', () => {
  it('PTO shows the PTO balance and saves a PTO entry, leaving vacation alone', async () => {
    const c = await mount();
    await pickPersonA(c);
    expect(stat(c, 'Remaining')).toBe('12.0 days'); // vacation by default
    await click(typePill(c, 'PTO'));
    expect(q(c, '[data-record-time-off]').getAttribute('data-record-time-off')).toBe('pto');
    expect(stat(c, 'Remaining')).toBe('5.0 days');
    await type(q(c, '[data-rv-start]'), `${Y}-03-01`);
    await type(q(c, '[data-rv-end]'), `${Y}-03-02`);
    expect(q(c, '[data-rv-confirm]').textContent).toBe(`This will record 2 days of PTO for Test Person A, Mar 1 – Mar 2, ${Y}. Remaining after: 3 days.`);
    await click(q(c, '[data-rv-record]'));
    const reqs = rows('time_off_requests');
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ bucket: 'pto', status: 'approved', start_date: `${Y}-03-01`, end_date: `${Y}-03-02` });
    expect(Number(reqs[0].days_requested)).toBe(2);
    expect(usedOf('pto')).toBe(2);
    expect(usedOf('vacation')).toBe(0);
    expect(q(c, '[data-rv-msg="good"]').textContent).toMatch(/2 days of PTO recorded for Test Person A/);
  });

  it('PTO defaults to every calendar day (a PTO request in the app counts the same); vacation to 5 per week', async () => {
    expect(recordDefaultDays('pto', `${Y}-03-01`, `${Y}-03-07`)).toBe(7);
    expect(recordDefaultDays('vacation', `${Y}-03-01`, `${Y}-03-07`)).toBe(5);
    expect(recordDefaultDays('holiday', `${Y}-11-26`, `${Y}-11-26`)).toBe(1);
  });

  it('an over-balance PTO entry is blocked with PTO wording', async () => {
    const c = await mount();
    await pickPersonA(c);
    await click(typePill(c, 'PTO'));
    await type(q(c, '[data-rv-start]'), `${Y}-03-01`);
    await type(q(c, '[data-rv-end]'), `${Y}-03-07`);
    expect(q(c, '[data-rv-over]').textContent).toBe('Test Person A has only 5 PTO days remaining. To record more, add days with Adjust on the Users tab first.');
    expect(q(c, '[data-rv-record]').disabled).toBe(true);
  });
});

describe('Record Time Off: PTO in hours', () => {
  it('shows and takes hours, and stores days', async () => {
    expect(fromDisplayAmount(12, HOURS_PTO, 'pto')).toBe(1.5);
    expect(fromDisplayAmount(3, HOURS_PTO, 'vacation')).toBe(3);
    const c = await mount({ policies: HOURS_PTO });
    await pickPersonA(c);
    await click(typePill(c, 'PTO'));
    expect(stat(c, 'Remaining')).toBe('40.0 hrs');
    await type(q(c, '[data-rv-start]'), `${Y}-03-01`);
    await type(q(c, '[data-rv-end]'), `${Y}-03-02`);
    expect(q(c, '[data-rv-days]').getAttribute('data-rv-unit')).toBe('hours');
    expect(q(c, '[data-rv-days]').value).toBe('16');
    await type(q(c, '[data-rv-days]'), '3');
    expect(q(c, '[data-rv-problem]').textContent).toMatch(/quarter days of 2 hrs/);
    expect(q(c, '[data-rv-record]').disabled).toBe(true);
    await type(q(c, '[data-rv-days]'), '12');
    expect(q(c, '[data-rv-confirm]').textContent).toContain('12.0 hrs of PTO');
    await click(q(c, '[data-rv-record]'));
    expect(Number(rows('time_off_requests')[0].days_requested)).toBe(1.5);
    expect(usedOf('pto')).toBe(1.5);
  });
});

describe('Record Time Off: Holiday', () => {
  it('is one day, counts 1, and saves a holiday entry', async () => {
    const c = await mount();
    await pickPersonA(c);
    await click(typePill(c, 'Holiday'));
    expect(q(c, '[data-rv-end]')).toBeNull();
    await type(q(c, '[data-rv-start]'), `${Y}-11-26`);
    expect(q(c, '[data-rv-days]').value).toBe('1');
    expect(q(c, '[data-rv-days]').disabled).toBe(true);
    await click(q(c, '[data-rv-record]'));
    const r = rows('time_off_requests')[0];
    expect(r).toMatchObject({ bucket: 'holiday', start_date: `${Y}-11-26`, end_date: `${Y}-11-26`, status: 'approved' });
    expect(Number(r.days_requested)).toBe(1);
    expect(usedOf('holiday')).toBe(1);
  });

  it('refuses a day outside a holiday month, and a second day in the same holiday month', async () => {
    seed([bal('holiday', 3, 1)], [{ id: 'h-1', person_id: 'p-a', loc: '3708', bucket: 'holiday', status: 'approved', start_date: `${Y}-12-24`, end_date: `${Y}-12-24`, days_requested: 1, paid: true, current_step: 1, created_at: '2026-12-01T00:00:00Z' }]);
    const c = await mount();
    await pickPersonA(c);
    await click(typePill(c, 'Holiday'));
    await type(q(c, '[data-rv-start]'), `${Y}-03-10`);
    expect(q(c, '[data-rv-problem]').textContent).toMatch(/not in a holiday month/);
    await type(q(c, '[data-rv-start]'), `${Y}-12-26`);
    expect(q(c, '[data-rv-problem]').textContent).toMatch(/already has their Christmas day on record/);
    expect(q(c, '[data-rv-record]').disabled).toBe(true);
  });
});

describe('Record Time Off: backdating (owner, 2026-12-21: "Let all admins backdate")', () => {
  it('a Time Off admin who is NOT a super admin can record a past date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${Y}-03-10T12:00:00`));
    expect(BACKDATE_TIME_OFF_RULE).toBe('any_time_off_admin');
    // Rule itself: a plain grant row (superAdmin false) is enough; someone with no grant and no admin role is not.
    expect(canBackdateTimeOff({ me: { id: 'u-1', role: 'manager' }, admins: [{ personId: 'u-1', superAdmin: false }] })).toBe(true);
    expect(canBackdateTimeOff({ me: { id: 'u-1', role: 'manager' }, admins: [] })).toBe(false);
    const c = await mount({ me: { id: 'admin-1', name: 'Backup Admin', role: 'manager' }, admins: [{ personId: 'admin-1', superAdmin: false }], isTimeOffAdmin: false });
    await pickPersonA(c);
    expect(q(c, '[data-rv-start]').getAttribute('min')).toBe(`${Y}-01-01`);
    expect(q(c, '[data-rv-no-backdate]')).toBeNull();
    await type(q(c, '[data-rv-start]'), `${Y}-03-01`);
    await type(q(c, '[data-rv-end]'), `${Y}-03-05`);
    expect(q(c, '[data-rv-problem]')).toBeNull();
    // A past entry previews as Taken, not Scheduled.
    expect(q(c, '[data-rv-after="Taken"]').textContent).toContain('5.0 days');
    await click(q(c, '[data-rv-record]'));
    expect(rows('time_off_requests')[0]).toMatchObject({ bucket: 'vacation', status: 'approved', start_date: `${Y}-03-01` });
    expect(usedOf('vacation')).toBe(5);
  });
});

describe('Record Time Off: your own time off (owner, 2026-12-23)', () => {
  const asMe = { me: { id: 'p-a', name: 'Test Person A', role: 'gm' } };
  const withRule = async (answer, fn) => {
    const rpc = vi.spyOn(H.backend.client, 'rpc').mockImplementation(async (f) => (f === 'may_approve_own_time_off' ? { data: answer, error: null } : { data: 0, error: null }));
    try { await fn(); } finally { rpc.mockRestore(); }
  };
  it('an admin not on the list is told right away and cannot save', async () => {
    await withRule(false, async () => {
      const c = await mount(asMe); await pickPersonA(c);
      expect(q(c, '[data-rv-problem]').textContent).toMatch(/can't record your own time off/);
      expect(q(c, '[data-rv-record]')?.disabled ?? true).toBe(true);
    });
  });
  it('an admin on the list, and anyone else\'s time off, are unchanged', async () => {
    await withRule(true, async () => { const c = await mount(asMe); await pickPersonA(c); expect(q(c, '[data-rv-problem]')).toBeNull(); });
    document.body.innerHTML = '';
    await withRule(false, async () => { const c = await mount(); await pickPersonA(c); expect(q(c, '[data-rv-problem]')).toBeNull(); });
  });
});
