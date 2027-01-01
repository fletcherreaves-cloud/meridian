// @ts-nocheck
// Owner, 2027-01-01: an email for every approval, and the person who works above the stores must hear about their own decision.
// Runs the real decideTimeOffRequest against the in-memory backend.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';

const H = vi.hoisted(() => ({ backend: null, info: async () => ({ data: [], error: null }), asked: [], notices: [] }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (t) => {
      const api = H.backend.client.from(t);
      if (t === 'app_notifications') { const ins = api.insert.bind(api); api.insert = rows => { H.notices.push(...[].concat(rows)); return ins(rows); }; }
      return api;
    },
    rpc: (n, a) => n === 'time_off_approval_email_info' ? (H.asked.push(a), H.info()) : H.backend.client.rpc(n, a),
    functions: { invoke: async () => ({ data: null, error: null }) },
    auth: { getUser: (...a) => H.backend.client.auth.getUser(...a), onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a), getSession: async () => ({ data: { session: null } }) },
  }),
}));
let lib;
const BAL = { person_id: 'p-tech', loc: '99999', bucket: 'pto', year: 2027, granted_days: 5, carried_in_days: 0, used_days: 0, adjusted_days: 0, grant_source: 'auto' };
const REQ = { id: 'req-1', person_id: 'p-tech', loc: '', bucket: 'pto', status: 'pending', start_date: '2027-04-26', end_date: '2027-04-27', days_requested: 2, paid: true, current_step: 1 };
beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => '2027-01-01T15:00:00.000Z' });
  lib = await import('../lib/supabase.js');
});
beforeEach(() => {
  H.backend.reset({ time_off_requests: [{ ...REQ }], time_off_balances: [{ ...BAL }], time_off_audit_log: [] });
  H.backend.setUid('p-boss'); H.asked = []; H.notices = [];
  H.info = async () => ({ data: [{ recipient_id: 'p-office', person_name: 'Tia Tech', approver_name: 'Dirk Director' }], error: null });
});
const to = id => H.notices.filter(r => r.target_user_ids?.[0] === id);

describe('after an approval', () => {
  it('the person is told, with no store on the notice when they have none', async () => {
    expect((await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' })).error).toBeNull();
    expect(to('p-tech')).toHaveLength(1);
    expect(to('p-tech')[0].loc).toBeNull();
  });
  it('a person with a store keeps the store on theirs', async () => {
    H.backend.reset({ time_off_requests: [{ ...REQ, loc: '3708' }], time_off_balances: [{ ...BAL }], time_off_audit_log: [] });
    await lib.decideTimeOffRequest({ id: 'req-1', status: 'denied', comment: 'short staffed' });
    expect(to('p-tech')[0].loc).toBe('3708');
  });
  it('the people picked in settings get an email only, saying who, what, when and who approved, with no approve buttons', async () => {
    await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' });
    expect(H.asked).toEqual([{ p_request_id: 'req-1' }]);
    const [n] = to('p-office');
    expect(n.title).toBe('Approved: time off for Tia Tech');
    expect(n.detail).toMatch(/Works above the stores[\s\S]*PTO: .*2 days[\s\S]*Approved by Dirk Director/);
    expect(n.dismissed_at).toBeTruthy(); // never an alert in the app
    expect(n.notify_email).toBe(true);
    expect(JSON.stringify(n.payload || {})).not.toContain('requestId');
  });
  it('a denial sends none, and a failed lookup never fails the approval', async () => {
    await lib.decideTimeOffRequest({ id: 'req-1', status: 'denied', comment: 'no' });
    expect(H.asked).toHaveLength(0);
    H.backend.reset({ time_off_requests: [{ ...REQ }], time_off_balances: [{ ...BAL }], time_off_audit_log: [] });
    H.info = async () => { throw new Error('offline'); };
    expect((await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' })).error).toBeNull();
    expect(to('p-tech')).toHaveLength(2);
  });
});

describe('the database side', () => {
  const sql = readFileSync(process.cwd() + '/supabase/schema-timeoff-approval-emails-2027-01-01.sql', 'utf8');
  it('answers only the person who may decide, only for an approved request, and never names the caller or the requester', () => {
    for (const part of ["r.status = 'approved'", 'c.id <> auth.uid()', 'c.id <> r.person_id', 'can_decide_time_off(r.loc, r.person_id)', 'from public, anon', "set search_path to 'public', 'pg_temp'", 'current_tenant_id()']) expect(sql).toContain(part);
  });
});
