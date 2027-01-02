// @ts-nocheck
// Approvals made before v6.359 for people above the stores were saved, but the person was never told. This job sends those, once.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { missedDecisions, runMissedNotices } from '../../scripts/time-off-missed-notices.mjs';

const req = (id, person_id, status = 'approved', over = {}) => ({ id, person_id, loc: '', bucket: 'pto', start_date: '2027-04-26', end_date: '2027-04-27', days_requested: 2, status, decided_at: '2026-12-31T16:00:00Z', ...over });
const act = (target_id, actor_id, action = 'request.approve') => ({ target_id, actor_id, action, created_at: '2026-12-31T16:00:01Z' });
const told = (person, created_at = '2026-12-31T16:00:02Z', title = 'Your time off was approved!') => ({ title, target_user_ids: [person], payload: null, created_at });
const tables = () => ({
  time_off_requests: [req('r1', 'ann'), req('r2', 'bob'), req('r3', 'cat')],
  time_off_audit_log: [act('r1', 'boss'), act('r2', 'boss'), act('r3', 'cat')],
  app_notifications: [told('bob')],
  time_off_policies: [{ display_unit: 'days', hours_per_day: 8, units_by_bucket: {} }],
  time_off_balances: [{ granted_days: 3, carried_in_days: 0, adjusted_days: 0, used_days: 2 }],
  profiles: [{ id: 'ann', email: 'ann@personal.test', work_email: 'ann@work.test' }], user_settings: [],
});
// A table that answers every filter with its rows and remembers inserts.
function fakeDb(t) {
  return { t, from: name => {
    const q = { then: (ok, no) => Promise.resolve({ data: t[name] || [], error: null }).then(ok, no),
      insert: row => { (t[name] ||= []).push(...[].concat(row).map(r => ({ created_at: '2027-01-02T01:00:00Z', ...r }))); return Promise.resolve({ error: null }); } };
    return new Proxy(q, { get: (o, k) => (k in o ? o[k] : () => new Proxy(q, { get: (o2, k2) => (k2 in o2 ? o2[k2] : () => db2(name)) })) });
  } };
  function db2(name) { return fakeDb(t).from(name); }
}
const env = { TIMEOFF_EMAIL_MODE: 'recipient', get: k => env[k] };

describe('missed time off notices', () => {
  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
  it('finds only people someone else decided for and who were never told', () => {
    const t = tables();
    expect(missedDecisions({ requests: t.time_off_requests, decisions: t.time_off_audit_log, notices: t.app_notifications }).map(r => r.id)).toEqual(['r1']);
  });
  it('a notice for a different, later request does not hide the missed one', () => {
    expect(missedDecisions({ requests: [req('r1', 'ann')], decisions: [act('r1', 'boss')], notices: [told('ann', '2027-01-05T10:00:00Z')] })).toHaveLength(1);
  });
  it('no audit entry for the decision: left alone, not guessed', () => {
    expect(missedDecisions({ requests: [req('r1', 'ann')], decisions: [], notices: [] })).toEqual([]);
  });
  it('a dry run and a wrong count send nothing', async () => {
    const send = vi.fn(), db = fakeDb(tables());
    expect((await runMissedNotices({ db, send, env, dryRun: true })).found).toBe(1);
    await expect(runMissedNotices({ db, send, env, dryRun: false, expect: 3 })).rejects.toThrow('Expected 3, found 1');
    expect(send).not.toHaveBeenCalled();
    expect(db.t.app_notifications).toHaveLength(1);
  });
  it("sends the app's own approved notice to the sign-in address, without Approve and Deny buttons, and never twice", async () => {
    const send = vi.fn(async () => ({ ok: true, id: 'm1' })), db = fakeDb(tables());
    expect(await runMissedNotices({ db, send, env, dryRun: false, expect: 1 })).toMatchObject({ sent: 1, failed: 0 });
    const mail = send.mock.calls[0][0];
    expect(mail).toMatchObject({ to: 'ann@personal.test', subject: 'Your time off was approved!' });
    expect(mail.text).toBe('PTO: Apr 26 – Apr 27, 2027 (2 days)\nPTO left: 1.0 days');
    expect(mail.html).not.toMatch(/Approve|Deny/); // 'approved' is fine; the buttons are not
    expect(db.t.app_notifications.at(-1)).toMatchObject({ loc: null, notify_email: false, notify_push: false, target_user_ids: ['ann'] });
    expect((await runMissedNotices({ db, send, env, dryRun: false, expect: 1 })).found).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
