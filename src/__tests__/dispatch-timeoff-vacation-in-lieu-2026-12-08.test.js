// @ts-nocheck
// Vacation-in-lieu-of-PTO admin override (owner ask, 2026-12-08: "be able to use vacation time
// in lieu of pto when pto balance is zero at admin level"). Drives the REAL decideTimeOffRequest()
// (src/lib/supabase.js) against the in-memory Time Off backend (src/test-utils/
// fake-time-off-supabase.js), the same mocking convention time-off-e2e-harness.test.js uses --
// this exercises the real enforce_time_off_balance() model, which is what proves the override
// actually draws down the VACATION balance (not PTO) on approval, not just that the column write
// happened.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';

const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    // onAuthStateChange forwarded too (dispatch 2026-12-09, auth.getUser() caching) -- this
    // harness's setUid() fires an auth event through it so src/lib/supabase.js's cached
    // resolver invalidates correctly on every actor switch; see fake-time-off-supabase.js.
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const NOW = '2026-12-08T15:00:00.000Z';
const PERSON = 'f0000000-0000-4000-8000-000000000001';
let lib;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => NOW });
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });

function baseTables() {
  return {
    time_off_balances: [
      { person_id: PERSON, loc: '3708', bucket: 'pto', year: 2026, granted_days: 2, carried_in_days: 0, used_days: 2, adjusted_days: 0 }, // exhausted
      { person_id: PERSON, loc: '3708', bucket: 'vacation', year: 2026, granted_days: 10, carried_in_days: 0, used_days: 0, adjusted_days: 0 },
    ],
    time_off_requests: [
      { id: 'req-1', person_id: PERSON, loc: '3708', bucket: 'pto', start_date: '2026-12-10', end_date: '2026-12-10', days_requested: 1, status: 'pending', current_step: 1, paid: true, created_at: NOW },
    ],
    app_notifications: [],
    time_off_audit_log: [],
  };
}

beforeEach(() => {
  H.backend.reset(baseTables());
  H.backend.setNow(() => NOW);
  H.backend.setUid(null);
});

describe('decideTimeOffRequest overrideBucket (vacation-in-lieu-of-PTO)', () => {
  it('approving a PTO request with overrideBucket vacation rewrites the bucket and draws from vacation, not PTO', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved', overrideBucket: 'vacation' });
    expect(res.error).toBe(null);

    const { data: req } = await H.backend.client.from('time_off_requests').select('*').eq('id', 'req-1').maybeSingle();
    expect(req.bucket).toBe('vacation');
    expect(req.status).toBe('approved');

    const { data: balances } = await H.backend.client.from('time_off_balances').select('*');
    const pto = balances.find(b => b.bucket === 'pto');
    const vac = balances.find(b => b.bucket === 'vacation');
    expect(pto.used_days).toBe(2); // untouched -- the draw-down ran against the NEW bucket
    expect(vac.used_days).toBe(1); // the 1 requested day was booked here instead
  });

  it('approving the SAME request WITHOUT an override tries to draw from the exhausted PTO balance and fails, proving the override is what makes it succeed', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'approved' });
    expect(res.error).toMatch(/Insufficient pto balance/);
  });

  it('an override is ignored on a deny -- bucket stays pto', async () => {
    const res = await lib.decideTimeOffRequest({ id: 'req-1', status: 'denied', comment: 'Short-staffed', overrideBucket: 'vacation' });
    expect(res.error).toBe(null);
    const { data: req } = await H.backend.client.from('time_off_requests').select('*').eq('id', 'req-1').maybeSingle();
    expect(req.bucket).toBe('pto');
    expect(req.status).toBe('denied');
  });

  it('an override equal to the current bucket is a no-op patch (never writes bucket unnecessarily)', async () => {
    H.backend.reset({
      ...baseTables(),
      time_off_requests: [{ id: 'req-2', person_id: PERSON, loc: '3708', bucket: 'vacation', start_date: '2026-12-10', end_date: '2026-12-10', days_requested: 1, status: 'pending', current_step: 1, paid: true, created_at: NOW }],
    });
    const res = await lib.decideTimeOffRequest({ id: 'req-2', status: 'approved', overrideBucket: 'vacation' });
    expect(res.error).toBe(null);
    const { data: balances } = await H.backend.client.from('time_off_balances').select('*');
    expect(balances.find(b => b.bucket === 'vacation').used_days).toBe(1);
    expect(balances.find(b => b.bucket === 'pto').used_days).toBe(2); // unaffected
  });
});
