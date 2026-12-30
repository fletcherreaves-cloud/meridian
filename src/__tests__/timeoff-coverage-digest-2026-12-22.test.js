// @ts-nocheck
// Weekly Time Off coverage digest (2026-12-22, memory/plan-timeoff-weekly-digests-2026-12-22.md).
// The engine (src/engine/time-off-digest.js) is tested directly; the script (scripts/timeoff-coverage-digest.mjs) is
// driven end to end against the in-memory database the communication console tests already use, so its real reads,
// the owner_only gate, the opt-out, the once-a-week guard and the email_log writes all run. Fake names and addresses only.
import { timeOffEmailShell, emailButton } from '../../supabase/functions/_shared/invite-email.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  planCoverageDigests, buildCoverageDigestEmail, digestWeeks, isDigestWindow, shortRange, waitedLabel, digestStoresFor,
  receivesCoverageDigest, coverageEmailOn, compareStoreConcern, LOW_BALANCE_DAYS, STALE_PENDING_HOURS, chicagoDateKey,
  normalizeLowBalanceDays,
} from '../engine/time-off-digest.js';
import { runCoverageDigest } from '../../scripts/timeoff-coverage-digest.mjs';
import { createFakeCommsDb } from '../test-utils/fake-comms-db.js';
import { PULL_CATALOG } from '../engine/pull-catalog.js';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const HOUR = 3600 * 1000;

// Monday 2027-01-04, 8:11am Chicago (CST = UTC-6).
const MONDAY_8 = new Date('2027-01-04T14:11:00Z');
const ago = (h) => new Date(MONDAY_8.getTime() - h * HOUR).toISOString();

function world() {
  const profiles = [
    { id: 'gm-a', name: 'Gina Manager', email: 'gina@example.com', role: 'gm', accessible_locs: ['0003708'] },
    { id: 'gm-b', name: 'Glen Quiet', email: 'glen@example.com', role: 'gm', accessible_locs: ['5183'] },
    { id: 'gm-fl', name: 'Flo Coast', email: 'flo@example.com', role: 'gm', accessible_locs: ['6178'] },
    { id: 'as-1', name: 'Avery Super', email: 'avery@example.com', role: 'area_supervisor', accessible_locs: ['3708', '5183', '5985'] },
    { id: 'do-none', name: 'Dana Nostores', email: 'dana@example.com', role: 'do', accessible_locs: null },
    { id: 'own-1', name: 'Olive Owner', email: 'olive@example.com', role: 'owner', accessible_locs: null },
    { id: 'gm-gone', name: 'Gone Person', email: 'gone@example.com', role: 'gm', accessible_locs: ['3708'], disabled_at: ago(100) },
    { id: 'gm-test', name: 'Test Login', email: 'test@example.com', role: 'gm', accessible_locs: ['3708'], is_test: true },
    { id: 'crew-1', name: 'Casey Crew', email: 'casey@example.com', role: 'manager', accessible_locs: ['3708'] },
    { id: 'crew-2', name: 'Drew Crew', email: 'drew@example.com', role: 'manager', accessible_locs: ['3708'] },
    { id: 'crew-3', name: 'Eli Crew', email: 'eli@example.com', role: 'manager', accessible_locs: ['3708'] },
    { id: 'crew-4', name: 'Fay Crew', email: 'fay@example.com', role: 'manager', accessible_locs: ['5985'] },
  ];
  const requests = [
    // 3708: one waiting on the GM for 4 days (stale), one waiting on the AS, the GM's own request (never "to approve").
    { id: 'r1', person_id: 'crew-1', loc: '3708', bucket: 'vacation', start_date: '2027-01-18', end_date: '2027-01-20', days_requested: 3, status: 'pending', current_step: 1, created_at: ago(96) },
    { id: 'r2', person_id: 'crew-2', loc: '3708', bucket: 'pto', start_date: '2027-01-13', end_date: '2027-01-13', days_requested: 1, status: 'pending', current_step: 2, created_at: ago(20) },
    { id: 'r3', person_id: 'gm-a', loc: '3708', bucket: 'pto', start_date: '2027-01-22', end_date: '2027-01-22', days_requested: 1, status: 'pending', current_step: 1, created_at: ago(5) },
    // Approved: two people off Wed Jan 6 at 3708 (overlap), one off next week.
    { id: 'a1', person_id: 'crew-1', loc: '3708', bucket: 'pto', start_date: '2027-01-06', end_date: '2027-01-06', days_requested: 1, status: 'approved', current_step: 1, created_at: ago(400) },
    { id: 'a2', person_id: 'crew-3', loc: '3708', bucket: 'vacation', start_date: '2027-01-05', end_date: '2027-01-07', days_requested: 3, status: 'approved', current_step: 1, created_at: ago(400) },
    { id: 'a3', person_id: 'crew-2', loc: '3708', bucket: 'vacation', start_date: '2027-01-12', end_date: '2027-01-14', days_requested: 3, status: 'approved', current_step: 1, created_at: ago(400) },
    // Long past, and denied: neither shows.
    { id: 'old', person_id: 'crew-3', loc: '3708', bucket: 'pto', start_date: '2026-12-01', end_date: '2026-12-01', days_requested: 1, status: 'approved', current_step: 1, created_at: ago(900) },
    { id: 'den', person_id: 'crew-3', loc: '3708', bucket: 'pto', start_date: '2027-01-05', end_date: '2027-01-05', days_requested: 1, status: 'denied', current_step: 1, created_at: ago(90) },
    // 5985: one off next week.
    { id: 'a4', person_id: 'crew-4', loc: '5985', bucket: 'pto', start_date: '2027-01-11', end_date: '2027-01-11', days_requested: 1, status: 'approved', current_step: 1, created_at: ago(300) },
  ];
  const steps = [
    { request_id: 'r1', step_order: 1, approver_person_id: 'gm-a', decision: 'pending' },
    { request_id: 'r1', step_order: 2, approver_person_id: 'as-1', decision: 'pending' },
    { request_id: 'r2', step_order: 1, approver_person_id: 'gm-a', decision: 'escalated' },
    { request_id: 'r2', step_order: 2, approver_person_id: 'as-1', decision: 'pending' },
    { request_id: 'r3', step_order: 1, approver_person_id: 'as-1', decision: 'pending' },
  ];
  const balances = [
    { person_id: 'crew-1', loc: '3708', bucket: 'pto', year: 2027, granted_days: 5, carried_in_days: 0, used_days: 4.5, adjusted_days: 0 }, // 0.5 left -> low
    { person_id: 'crew-2', loc: '3708', bucket: 'vacation', year: 2027, granted_days: 10, carried_in_days: 0, used_days: 3, adjusted_days: 0 }, // fine
    { person_id: 'crew-3', loc: '3708', bucket: 'vacation', year: 2027, granted_days: 0, carried_in_days: 0, used_days: 0, adjusted_days: 0 }, // never granted -> not "low"
    { person_id: 'crew-3', loc: '3708', bucket: 'pto', year: 2026, granted_days: 5, carried_in_days: 0, used_days: 5, adjusted_days: 0 }, // last year -> ignored
    { person_id: 'crew-4', loc: '5985', bucket: 'vacation', year: 2027, granted_days: 5, carried_in_days: 0, used_days: 5, adjusted_days: 0 }, // 0 left -> low
  ];
  return { profiles, requests, steps, balances };
}

function camel(w) {
  return {
    profiles: w.profiles,
    requests: w.requests.map(r => ({ id: r.id, personId: r.person_id, loc: r.loc, bucket: r.bucket, startDate: r.start_date, endDate: r.end_date, daysRequested: r.days_requested, status: r.status, currentStep: r.current_step, createdAt: r.created_at })),
    steps: w.steps.map(s => ({ requestId: s.request_id, stepOrder: s.step_order, approverPersonId: s.approver_person_id })),
    balances: w.balances.map(b => ({ personId: b.person_id, loc: b.loc, bucket: b.bucket, year: b.year, grantedDays: b.granted_days, carriedInDays: b.carried_in_days, usedDays: b.used_days, adjustedDays: b.adjusted_days })),
  };
}

describe('calendar + small helpers', () => {
  it('weeks are Monday-Sunday in Chicago, and the window is Monday 8-10am Chicago in both seasons', () => {
    const w = digestWeeks(MONDAY_8);
    expect(w.thisWeek).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    expect(w.nextWeek).toEqual({ from: '2027-01-11', to: '2027-01-17' });
    // Sunday 11pm Chicago is still Sunday even though it is Monday in UTC.
    expect(chicagoDateKey(new Date('2027-01-04T05:00:00Z'))).toBe('2027-01-03');
    expect(isDigestWindow(new Date('2027-01-04T14:11:00Z'))).toBe(true);  // CST, 8:11
    expect(isDigestWindow(new Date('2027-01-04T13:11:00Z'))).toBe(false); // CST, 7:11
    expect(isDigestWindow(new Date('2027-07-05T13:11:00Z'))).toBe(true);  // CDT, 8:11
    expect(isDigestWindow(new Date('2027-07-05T14:11:00Z'))).toBe(true);  // CDT, 9:11 (the once-a-week guard stops a repeat)
    expect(isDigestWindow(new Date('2027-01-05T14:11:00Z'))).toBe(false); // Tuesday
  });
  it('formats ranges and waits for a phone', () => {
    expect(shortRange('2027-01-05', '2027-01-05')).toBe('Jan 5');
    expect(shortRange('2027-01-05', '2027-01-07')).toBe('Jan 5-7');
    expect(shortRange('2027-01-30', '2027-02-02')).toBe('Jan 30-Feb 2');
    expect(waitedLabel(5)).toBe('5 hours');
    expect(waitedLabel(30)).toBe('1 day');
    expect(waitedLabel(96)).toBe('4 days');
  });
  it('roles, scope and the opt-out', () => {
    expect(['gm', 'area_supervisor', 'om', 'do', 'vp'].every(r => receivesCoverageDigest(r))).toBe(true);
    expect(receivesCoverageDigest('owner')).toBe(false);
    expect(receivesCoverageDigest('manager')).toBe(false);
    expect(coverageEmailOn(undefined)).toBe(true);
    expect(coverageEmailOn({ push: true, digest: false })).toBe(true); // the old 'digest' key does not opt anyone out
    expect(coverageEmailOn({ coverageEmail: false })).toBe(false);
    expect(digestStoresFor({ role: 'area_supervisor', accessible_locs: ['3708', '6178', '99999', '__none__'] })).toEqual(['3708']);
    expect(digestStoresFor({ role: 'area_supervisor', accessible_locs: ['3708', '6178'] }, { enabledStates: ['OK', 'FL'] })).toEqual(['3708', '6178']);
    expect(digestStoresFor({ role: 'do', accessible_locs: null })).toEqual([]); // null below admin/owner = no stores
    expect(digestStoresFor({ role: 'owner', accessible_locs: null }, { extra: true }).length).toBeGreaterThan(10);
    expect(digestStoresFor({ role: 'owner', accessible_locs: null })).toEqual([]); // not picked in Settings -> nothing
    // A picked office-staff super admin covers every store; one who is not a super admin only their own.
    expect(digestStoresFor({ role: 'office_staff', accessible_locs: null }, { extra: true, allStores: true }).length).toBeGreaterThan(10);
    expect(digestStoresFor({ role: 'office_staff', accessible_locs: ['3708'] }, { extra: true })).toEqual(['3708']);
    expect(digestStoresFor({ role: 'office_staff', accessible_locs: null }, { extra: true })).toEqual([]);
    expect([null, '', 'x', 0, 2.5, -3, 99].map(normalizeLowBalanceDays)).toEqual([1, 1, 1, 0, 2.5, 0, 30]);
  });
});

describe('planCoverageDigests', () => {
  const plan = (o = {}) => planCoverageDigests({ ...camel(world()), now: MONDAY_8, ...o });

  it('GM store digest: waiting on you vs someone else, own request left out, off this/next week, overlap, low balance', () => {
    const { digests } = plan();
    const g = digests.find(d => d.recipient.id === 'gm-a');
    expect(g.kind).toBe('store');
    const s = g.stores[0];
    expect(s.loc).toBe('3708');
    expect(s.pending.map(p => [p.id, p.onYou, p.stale])).toEqual([['r1', true, true], ['r2', false, false]]); // r3 is the GM's own
    expect(s.pending[1].approverName).toBe('Avery Super');
    expect(g.waitingOnYou.map(p => p.id)).toEqual(['r1']);
    expect(s.offThisWeek.map(o => o.id)).toEqual(['a2', 'a1']);
    expect(s.offNextWeek.map(o => o.id)).toEqual(['a3']);
    expect(s.overlaps.map(o => [o.date, o.personIds.length])).toEqual([['2027-01-06', 2]]);
    expect(s.lowBalances.map(b => [b.name, b.bucket, b.available])).toEqual([['Casey Crew', 'pto', 0.5]]);
  });

  it('above-store roll-up: one digest over all stores, worst first; own requests left out; waiting-on-you across stores', () => {
    const { digests } = plan();
    const a = digests.find(d => d.recipient.id === 'as-1');
    expect(a.kind).toBe('rollup');
    expect(a.stores.map(s => s.loc)).toEqual(['3708', '5985', '5183']);
    expect(a.waitingOnYou.map(p => p.id).sort()).toEqual(['r2', 'r3']);
    expect(digests.filter(d => d.recipient.id === 'as-1')).toHaveLength(1);
  });

  it('who is left out, and why', () => {
    const { digests, skipped } = plan();
    const ids = digests.map(d => d.recipient.id);
    expect(ids).not.toContain('gm-gone');
    expect(ids).not.toContain('gm-test');
    expect(ids).not.toContain('crew-1');
    expect(ids).not.toContain('own-1'); // admins off by default
    expect(ids).not.toContain('gm-fl'); // Florida is switched off in Time Off
    const why = Object.fromEntries(skipped.map(s => [s.profileId, s.reason]));
    expect(why['gm-b']).toBe('nothing_to_report');
    expect(why['do-none']).toBe('no_stores');
    expect(plan({ extraIds: new Set(['own-1']) }).digests.map(d => d.recipient.id)).toContain('own-1');
    expect(plan({ sendAllClear: true }).digests.map(d => d.recipient.id)).toContain('gm-b');
    expect(plan({ prefsByUserId: new Map([['gm-a', { coverageEmail: false }]]) }).skipped.find(s => s.profileId === 'gm-a').reason).toBe('opted_out');
  });

  it('low balances alone never trigger an email', () => {
    const w = camel(world());
    w.requests = w.requests.filter(r => r.loc !== '5985');
    const { skipped } = planCoverageDigests({ ...w, now: MONDAY_8, profiles: [{ id: 'gm-c', name: 'Cal', email: 'c@example.com', role: 'gm', accessible_locs: ['5985'] }, ...w.profiles] });
    expect(skipped.find(s => s.profileId === 'gm-c').reason).toBe('nothing_to_report');
  });

  it('concern order: stale requests beat overlaps beat plain pending', () => {
    const base = { loc: '1', pending: [], overlaps: [], offThisWeek: [], offNextWeek: [], lowBalances: [] };
    const stale = { ...base, loc: '9', pending: [{ stale: true }] };
    const overlap = { ...base, loc: '2', overlaps: [{ personIds: [1, 2, 3] }] };
    const pend = { ...base, loc: '3', pending: [{ stale: false }, { stale: false }] };
    expect([pend, base, overlap, stale].sort(compareStoreConcern).map(s => s.loc)).toEqual(['9', '2', '3', '1']);
  });
});

describe('the email', () => {
  const { digests } = planCoverageDigests({ ...camel(world()), now: MONDAY_8 });
  const gm = digests.find(d => d.recipient.id === 'gm-a');
  const as = digests.find(d => d.recipient.id === 'as-1');

  it('store email: action line first, plain sections, deep links, how to stop it', () => {
    const e = buildCoverageDigestEmail(gm, { now: MONDAY_8, appUrl: 'https://app.example.com/', storeName: l => `Store ${l}` });
    expect(e.subject).toBe('Time Off, week of Jan 4, Store 3708: 2 to approve, 2 off this week, 1 overlap');
    expect(e.text).toContain('Decide the 1 request waiting on you (oldest: 4 days). Check the schedule for Wed Jan 6: 2 people off.');
    expect(e.text).toContain('Casey Crew · Vacation Jan 18-20 · waiting 4 days (over 3 days)');
    expect(e.text).toContain('Drew Crew · PTO Jan 13 · waiting 20 hours · with Avery Super');
    expect(e.text).toContain(`Low balances (under ${LOW_BALANCE_DAYS} day of PTO or vacation left for 2027)`);
    expect(e.text).toContain('Casey Crew · PTO 0.5 days left');
    expect(e.html).toContain('https://app.example.com/?panel=time-off&amp;tab=approvals');
    expect(e.html).toContain('https://app.example.com/?panel=time-off&amp;tab=calendar');
    expect(e.text).toContain('turn off Weekly coverage email');
    expect(e.html).not.toContain('Preview:');
  });

  it('wears the Time Off look, with the one thing to do as a button', () => {
    const opts = { now: MONDAY_8, appUrl: 'https://app.example.com', storeName: l => `Store ${l}` };
    const g = buildCoverageDigestEmail(gm, opts).html, m = buildCoverageDigestEmail(as, opts).html;
    const shell = timeOffEmailShell('').split('</div>')[0]; // the invite's own heading and frame
    for (const html of [g, m]) { expect(html.startsWith(shell)).toBe(true); expect(html).not.toMatch(/#0a66c2|<ul|undefined|\[object/); }
    expect(g).toContain(emailButton('https://app.example.com/?panel=time-off&amp;tab=approvals', 'Open Approvals'));
    expect(g).toContain('<strong>Casey Crew</strong><br><span style="color:#555555">Vacation Jan 18-20 · waiting 4 days (over 3 days)</span>');
    expect(g).toContain('<strong>Wed Jan 6</strong><br>');
    const none = buildCoverageDigestEmail({ ...as, waitingOnYou: [], stores: as.stores.map(s => ({ ...s, pending: [] })) }, opts).html;
    expect(none).toContain(emailButton('https://app.example.com/?panel=time-off&amp;tab=calendar', 'Open Team Calendar'));
    expect(none).not.toContain('Open Approvals');
  });

  it('does not promise to come every Monday, because it skips a week with nothing to show', () => {
    for (const d of [gm, as]) {
      const e = buildCoverageDigestEmail(d, { now: MONDAY_8 });
      for (const t of [e.text, e.html]) { expect(t).toContain('only in weeks with something to show'); expect(t).not.toContain('every Monday'); }
    }
    expect(buildCoverageDigestEmail({ ...gm, hasNews: false }, { now: MONDAY_8 }).text).toContain('You get this every Monday at 8am'); // the all-clear option
  });

  it('roll-up email: store blocks worst first, all-clear stores named once', () => {
    const e = buildCoverageDigestEmail(as, { now: MONDAY_8, appUrl: 'https://app.example.com', storeName: l => `Store ${l}` });
    expect(e.subject).toContain('your 3 stores');
    const i3708 = e.text.indexOf('* Store 3708'), i5985 = e.text.indexOf('* Store 5985');
    expect(i3708).toBeGreaterThan(-1);
    expect(i5985).toBeGreaterThan(i3708);
    expect(e.text).toContain('All clear: Store 5183.');
    expect(e.text).toContain('Waiting on you (2)');
  });

  it('owner preview is labelled with who it was meant for', () => {
    const e = buildCoverageDigestEmail(gm, { now: MONDAY_8, storeName: l => l, preview: { name: 'Gina Manager', email: 'gina@example.com', noAddress: false } });
    expect(e.subject.startsWith('[For Gina Manager, GM] ')).toBe(true);
    expect(e.html).toContain('meant for <strong>Gina Manager</strong>');
    const none = buildCoverageDigestEmail(gm, { now: MONDAY_8, preview: { name: 'Gina Manager', email: '', noAddress: true } });
    expect(none.html).toContain('No usable email is on file');
  });

  it('escapes names', () => {
    const w = camel(world());
    w.profiles = w.profiles.map(p => p.id === 'crew-1' ? { ...p, name: '<b>Evil</b>' } : p);
    const d = planCoverageDigests({ ...w, now: MONDAY_8 }).digests.find(x => x.recipient.id === 'gm-a');
    expect(buildCoverageDigestEmail(d, { now: MONDAY_8 }).html).not.toContain('<b>Evil</b>');
  });
});

describe('scripts/timeoff-coverage-digest.mjs (end to end against an in-memory database)', () => {
  // The fake database stamps created_at with the wall clock (as Postgres would); pin it to the run's own Monday so the
  // once-a-week guard reads the rows this test wrote.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(MONDAY_8); });
  afterEach(() => { vi.useRealTimers(); });
  function setup({ prefs = [], logRows = [], sups = [], settings = null, superAdmins = [] } = {}) {
    const w = world();
    const db = createFakeCommsDb({
      profiles: w.profiles, time_off_requests: w.requests, time_off_approval_steps: w.steps, time_off_balances: w.balances,
      time_off_policies: [{ id: 1, display_unit: 'days', hours_per_day: 8, units_by_bucket: {}, enabled_states: ['OK'] }],
      user_settings: prefs.map(([user_id, value]) => ({ user_id, key: 'timeoff_notif_prefs', value })),
      email_log: logRows, email_suppressions: sups,
      time_off_comm_settings: settings ? [{ tenant_id: '00000000-0000-0000-0000-000000000001', ...settings }] : [],
      time_off_admins: superAdmins.map(person_id => ({ person_id, super_admin: true })),
    });
    if (superAdmins.includes('staff-1')) db.tables.profiles.push({ id: 'staff-1', name: 'Stacy Office', email: 'stacy@example.com', role: 'office_staff', accessible_locs: null });
    const sent = [];
    const send = vi.fn(async (m) => { sent.push(m); return { ok: true, id: 'res_' + sent.length, error: null }; });
    return { db, send, sent };
  }
  const run = (s, o = {}) => runCoverageDigest({ db: s.db, send: s.send, now: MONDAY_8, env: {}, log: () => {}, sleep: async () => {}, ...o });

  it('owner_only (the default): every digest goes to the owner only, labelled, and is logged as kind digest', async () => {
    const s = setup();
    const r = await run(s);
    expect(r.mode).toBe('owner_only');
    expect(r.sent).toBe(2); // gm-a store digest + as-1 roll-up
    const owner = s.sent[0].to;
    expect(s.sent.every(m => m.to === owner)).toBe(true);
    expect(s.sent.map(m => m.to)).not.toContain('gina@example.com');
    expect(s.sent.map(m => m.subject.slice(0, 32)).sort()).toEqual(['[For Avery Super, Area Superviso', '[For Gina Manager, GM] Time Off,']);
    expect(s.sent[0].fromName).toBe('Time Off');
    const logged = s.db.tables.email_log.filter(x => x.kind === 'digest');
    expect(logged.map(x => [x.profile_id, x.loc, x.provider_message_id, x.status]).sort()).toEqual([['as-1', null, 'res_2', 'sent'], ['gm-a', '3708', 'res_1', 'sent']].sort());
    expect(logged.every(x => x.recipient_email === owner && x.meta.mode === 'owner_only')).toBe(true);
  });

  it('Settings drive the real run: the saved low-balance line and the picked extra people', async () => {
    const on = { env: { TIMEOFF_EMAIL_MODE: 'recipient' } };
    const s = setup({ settings: { low_balance_days: 0.5, coverage_extra_recipient_ids: ['own-1', 'staff-1'] }, superAdmins: ['staff-1'] });
    await run(s, on);
    expect(s.sent.map(m => m.to).sort()).toEqual(['avery@example.com', 'gina@example.com', 'olive@example.com', 'stacy@example.com']);
    const gm = s.sent.find(m => m.to === 'gina@example.com'), staff = s.sent.find(m => m.to === 'stacy@example.com');
    expect(gm.text).not.toContain('Low balances'); // 0.5 left is not under 0.5
    expect(staff.text).toContain('Low balances (under 0.5 days'); // 0 left at 5985
    expect(staff.text).toContain('take your name off the Weekly coverage email list');
    expect(gm.text).toContain('turn off Weekly coverage email');
    const high = setup({ settings: { low_balance_days: 8, coverage_extra_recipient_ids: [] } });
    await run(high, on);
    expect(high.sent.map(m => m.to).sort()).toEqual(['avery@example.com', 'gina@example.com']); // nobody extra picked
    expect(high.sent.find(m => m.to === 'gina@example.com').text).toContain('Low balances (under 8 days of PTO or vacation left for 2027) (2)');
    const off = setup({ settings: { low_balance_days: 0 } });
    await run(off, on);
    expect(off.sent.some(m => m.text.includes('Low balances'))).toBe(false);
  });

  it('recipient mode sends to each person, honours the allowlist and the opt-out', async () => {
    const s = setup({ prefs: [['as-1', { push: true, coverageEmail: false, savedAt: 1 }]] });
    const r = await run(s, { env: { TIMEOFF_EMAIL_MODE: 'recipient' } });
    expect(s.sent.map(m => m.to)).toEqual(['gina@example.com']);
    expect(r.skipped.find(x => x.profileId === 'as-1').reason).toBe('opted_out');
    const s2 = setup();
    await run(s2, { env: { TIMEOFF_EMAIL_MODE: 'recipient', TIMEOFF_EMAIL_ALLOWLIST: 'avery@example.com' } });
    expect(s2.sent.map(m => m.to)).toEqual(['avery@example.com']);
  });

  it('outside Monday 8am does nothing; a second run the same week sends nothing; a failed send is retried next run', async () => {
    const s = setup();
    expect((await run(s, { now: new Date('2027-01-04T13:11:00Z') })).skipped).toBe('window');
    await run(s);
    expect(s.send).toHaveBeenCalledTimes(2);
    const again = await run(s, { now: new Date('2027-01-04T15:11:00Z') });
    expect(again.sent).toBe(0);
    expect(s.send).toHaveBeenCalledTimes(2);

    const f = setup();
    f.send.mockImplementationOnce(async () => ({ ok: false, id: null, error: 'Resend 500: boom' }));
    const first = await run(f);
    expect(first.failed).toBe(1);
    expect(f.db.tables.email_log.filter(x => x.status === 'failed')).toHaveLength(1);
    const second = await run(f, { now: new Date('2027-01-04T15:11:00Z') });
    expect(second.sent).toBe(1); // only the one that failed
  });

  it('a 429 is retried once; dry run sends and logs nothing; a flagged address is skipped', async () => {
    const s = setup();
    s.send.mockImplementationOnce(async () => ({ ok: false, id: null, error: 'Resend 429: rate limit' }));
    const r = await run(s);
    expect(r.sent).toBe(2);
    expect(s.send).toHaveBeenCalledTimes(3);

    const d = setup();
    const dr = await run(d, { dryRun: true });
    expect(dr.results.filter(x => x.dryRun)).toHaveLength(2);
    expect(d.send).not.toHaveBeenCalled();
    expect(d.db.tables.email_log).toHaveLength(0);

    const b = setup({ sups: [{ email: 'gina@example.com', reason: 'bounced', cleared_at: null }] });
    await run(b, { env: { TIMEOFF_EMAIL_MODE: 'recipient' } });
    expect(b.sent.map(m => m.to)).toEqual(['avery@example.com']);
  });
});

describe('wiring (would fail if a call site were reverted)', () => {
  it('the script goes through the shared Time Off email gate and logs through email-log.js', () => {
    const src = read('scripts/timeoff-coverage-digest.mjs');
    expect(src).toMatch(/readTimeOffEmailConfig\(env\)/);
    expect(src).toMatch(/digestDelivery\(d, \{ config, planEmails: planTimeOffEmails \}\)/);
    expect(src).toMatch(/await logEmail\(db, \{\s*kind: 'digest'/);
  });
  it('the workflow is watched, catalogued, runs Mondays at both candidate hours and passes the gate variables', () => {
    const wf = read('.github/workflows/time-off-coverage-digest.yml');
    const name = wf.match(/^name:\s*(.+)$/m)[1].trim();
    expect(read('.github/workflows/sync-failure-watch.yml')).toContain(`      - ${name}\n`);
    expect(PULL_CATALOG.find(s => s.workflowFile === 'time-off-coverage-digest.yml')).toBeTruthy();
    expect(wf).toContain("cron: '11 13 * * 1'");
    expect(wf).toContain("cron: '11 14 * * 1'");
    expect(wf).toMatch(/TIMEOFF_EMAIL_MODE:\s+\$\{\{ vars\.TIMEOFF_EMAIL_MODE \|\| 'recipient' \}\}/);
    expect(wf).toMatch(/dry_run:/);
    expect(wf).toMatch(/force:/);
  });
  it('the profile screen saves the toggle under the key the script reads', () => {
    const src = read('src/views/time-off.js');
    expect(src).toMatch(/receivesCoverageDigest\(me\?\.role, me\?\.position_tag\) && \{ key: COVERAGE_EMAIL_PREF, label: 'Weekly coverage email'/);
    expect(read('src/engine/time-off-digest.js')).toMatch(/export const COVERAGE_EMAIL_PREF = 'coverageEmail'/);
    expect(STALE_PENDING_HOURS).toBe(72);
  });
  it('the full app can reach the switch too: a header Notifications button opens the profile screen in place', () => {
    const src = read('src/views/time-off.js');
    expect(src).toMatch(/!compactHeader && me && btn\(\{\s*onClick: \(\) => setOwnProfileOpen\(true\)/);
    expect(src).toMatch(/if \(\(profileOpen \|\| ownProfileOpen\) && me\) return h\(TimeOffProfileScreen/);
  });
  it('email deep links open only tabs the viewer can see', async () => {
    const { timeOffDeepLinkTab } = await import('../views/time-off.js');
    expect(timeOffDeepLinkTab('approvals', { iOversee: true })).toBe(true);
    expect(timeOffDeepLinkTab('approvals', {})).toBe(false);
    expect(timeOffDeepLinkTab('calendar', {})).toBe(false);
    expect(timeOffDeepLinkTab('calendar', { iOversee: true })).toBe(true);
    expect(timeOffDeepLinkTab('communications', { iOversee: true })).toBe(false);
    expect(timeOffDeepLinkTab('communications', { isAdmin: true })).toBe(true);
    expect(timeOffDeepLinkTab('users', { isAdmin: true })).toBe(false);
  });
});
