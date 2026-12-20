// @ts-nocheck
// Time Off go-live review, 2026-12-20: row-level security turns an approve/deny the caller may not make
// (a GM acting on a request routed to someone else, a request already gone) into a silent 0-row UPDATE,
// not an error. decideTimeOffRequest used to report success anyway, write an audit entry and send the
// employee an "approved"/"denied" notice for a decision that never happened. It must now return an error
// and do neither. Runs the real decideTimeOffRequest against the in-memory backend; the "RLS hides the
// row" case is modelled by making the UPDATE match nothing while the earlier SELECT still sees the row.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import { timeOffCurrentYear } from '../engine/time-off.js';

const H = vi.hoisted(() => ({ backend: null, hideUpdates: false }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => {
      const api = H.backend.client.from(table);
      if (table === 'time_off_requests' && H.hideUpdates) {
        const up = api.update.bind(api);
        api.update = (p) => { const b = up(p); const eq = b.eq.bind(b); b.eq = (c) => eq(c, '__hidden_by_rls__'); return b; };
      }
      return api;
    },
    rpc: (...a) => H.backend.client.rpc(...a),
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

let lib;
const Y = timeOffCurrentYear();
const REQ = { id: 'req-1', person_id: 'p-crew', loc: '3708', bucket: 'vacation', status: 'pending', start_date: `${Y}-03-02`, end_date: `${Y}-03-02`, days_requested: 1, paid: true, current_step: 1 };
const BAL = { person_id: 'p-crew', loc: '3708', bucket: 'vacation', year: Y, granted_days: 5, carried_in_days: 0, used_days: 0, adjusted_days: 0, grant_source: 'auto' };

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => '2026-12-20T15:00:00.000Z' });
  lib = await import('../lib/supabase.js');
});
beforeEach(() => {
  H.hideUpdates = false;
  H.backend.reset({ time_off_requests: [{ ...REQ }], time_off_balances: [{ ...BAL }], time_off_audit_log: [] });
  H.backend.setUid('gm-1');
});
const rows = async (t) => (await H.backend.client.from(t).select('*')).data || [];
const notifyWrites = () => H.backend.state.calls.filter(c => /notif/i.test(c.table) && c.op !== 'select');

describe('decideTimeOffRequest refuses to report a decision that did not happen', () => {
  it('a hidden (0-row) approve returns an error, writes no audit entry and sends no notice', async () => {
    H.hideUpdates = true;
    const before = H.backend.state.calls.length;
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' });
    expect(res.error).toMatch(/not changed/i);
    expect((await rows('time_off_requests'))[0].status).toBe('pending');
    expect(await rows('time_off_audit_log')).toHaveLength(0);
    expect(H.backend.state.calls.slice(before).filter(c => /notif/i.test(c.table) && c.op !== 'select')).toHaveLength(0);
    expect((await rows('time_off_balances'))[0].used_days).toBe(0);
  });
  it('a request that does not exist returns an error', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'no-such-request', status: 'denied', comment: 'x' });
    expect(res.error).toMatch(/not changed/i);
    expect(await rows('time_off_audit_log')).toHaveLength(0);
  });
  it('a real approve still works: status, balance, audit entry', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' });
    expect(res.error).toBeNull();
    expect((await rows('time_off_requests'))[0].status).toBe('approved');
    expect((await rows('time_off_balances'))[0].used_days).toBe(1);
    expect((await rows('time_off_audit_log')).map(r => r.action)).toContain('request.approve');
  });
});

describe('cancelTimeOffRequest refuses to report a cancel that did not happen', () => {
  it('a hidden (0-row) cancel returns an error and writes no audit entry', async () => {
    H.hideUpdates = true;
    const res = await lib.cancelTimeOffRequest('req-1');
    expect(res.error).toMatch(/not cancelled/i);
    expect((await rows('time_off_requests'))[0].status).toBe('pending');
    expect(await rows('time_off_audit_log')).toHaveLength(0);
  });
  it('a real cancel still works and is audited', async () => {
    const res = await lib.cancelTimeOffRequest('req-1');
    expect(res.error).toBeNull();
    expect((await rows('time_off_requests'))[0].status).toBe('cancelled');
    expect((await rows('time_off_audit_log')).map(r => r.action)).toContain('request.cancel');
  });
});

describe('a deny needs a reason (owner, 2026-12-20)', () => {
  it('refuses a deny with no reason or only spaces, and changes nothing', async () => {
    for (const comment of [undefined, '', '   ']) {
      const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'denied', comment });
      expect(res.error).toMatch(/reason/i);
    }
    expect((await rows('time_off_requests'))[0].status).toBe('pending');
    expect(await rows('time_off_audit_log')).toHaveLength(0);
  });
  it('a deny with a reason goes through', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'denied', comment: 'Short-staffed that week' });
    expect(res.error).toBeNull();
    expect((await rows('time_off_requests'))[0].status).toBe('denied');
  });
});
