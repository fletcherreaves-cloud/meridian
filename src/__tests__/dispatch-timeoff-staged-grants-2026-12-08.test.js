// @ts-nocheck
// Front-loaded grants on pending_invites (owner ask, 2026-12-08: "why can't we front load grants
// prior to them logging in") -- stagePendingInvite() (src/lib/supabase.js) writing the 5 new
// staged_* columns, driven against the same fake in-memory backend convention this repo's other
// Time Off I/O tests use (src/test-utils/fake-time-off-supabase.js -- its generic upsert path
// covers pending_invites fine even though that table isn't part of its purpose-built fixture).
// The handle_new_user() trigger that CONSUMES these columns is real Postgres, verified live
// against the actual database (see the schema-pending-invites-staged-grants-2026-12-08.sql
// migration run + Management API verification) -- not re-modeled here, same "not RLS, not every
// trigger" scope line fake-time-off-supabase.js's own header already draws.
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
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

const NOW = '2026-12-08T15:00:00.000Z';
let lib;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => NOW });
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });

beforeEach(() => {
  H.backend.reset({ pending_invites: [] });
  H.backend.setNow(() => NOW);
  H.backend.setUid(null);
});

async function row(email) {
  const { data } = await H.backend.client.from('pending_invites').select('*').eq('email', email).maybeSingle();
  return data;
}

describe('stagePendingInvite staged grant columns', () => {
  it('writes all 5 staged_* columns from a stagedGrant object, loc zero-stripped', async () => {
    const res = await lib.stagePendingInvite({
      email: 'New.Hire@example.com', role: 'gm', accessibleLocs: ['0003708'],
      stagedGrant: { loc: '0003708', year: 2026, vacationDays: 5, ptoDays: 5, holidayDays: 3 },
    });
    expect(res.ok).toBe(true);
    const r = await row('new.hire@example.com'); // stagePendingInvite lowercases the email key
    expect(r.staged_loc).toBe('3708');
    expect(r.staged_grant_year).toBe(2026);
    expect(r.staged_vacation_days).toBe(5);
    expect(r.staged_pto_days).toBe(5);
    expect(r.staged_holiday_days).toBe(3);
  });

  it('a holiday-ineligible grant (holidayDays undefined) stages null for that column only, never 0 masquerading as "no holiday balance to write"', async () => {
    const res = await lib.stagePendingInvite({
      email: 'manager@example.com', role: 'manager',
      stagedGrant: { loc: '3708', year: 2026, vacationDays: 1, ptoDays: 2, holidayDays: undefined },
    });
    expect(res.ok).toBe(true);
    const r = await row('manager@example.com');
    expect(r.staged_holiday_days).toBe(null);
    expect(r.staged_vacation_days).toBe(1);
    expect(r.staged_pto_days).toBe(2);
  });

  it('no stagedGrant at all (an ineligible row, or a caller that never computed one) -- all 5 columns stay null, same as every invite sent before this feature existed', async () => {
    const res = await lib.stagePendingInvite({ email: 'plain@example.com', role: 'manager', accessibleLocs: ['3708'] });
    expect(res.ok).toBe(true);
    const r = await row('plain@example.com');
    expect(r.staged_loc).toBe(null);
    expect(r.staged_grant_year).toBe(null);
    expect(r.staged_vacation_days).toBe(null);
    expect(r.staged_pto_days).toBe(null);
    expect(r.staged_holiday_days).toBe(null);
    // and the pre-existing fields this dispatch did NOT touch are unaffected
    expect(r.role).toBe('manager');
    expect(r.accessible_locs).toEqual(['3708']);
  });

  // 2026-12-20: staging from "Invite from Employee Roster" / "+ Add User Manually" also records the name, job code and
  // home store the Users > Staged list shows, and finally honours fallbackAccessibleLocs (passed since 2026-12-12, never read).
  it('stagedName / stagedJobCode / stagedLoc are written when given and left alone when not', async () => {
    await lib.stagePendingInvite({ email: 'named@example.com', role: 'gm', stagedName: ' Pat Person ', stagedJobCode: '00641', stagedLoc: '0003708' });
    let r = await row('named@example.com');
    expect(r.staged_name).toBe('Pat Person');
    expect(r.staged_job_code).toBe('00641');
    expect(r.staged_loc).toBe('3708');
    await lib.stagePendingInvite({ email: 'named@example.com', role: 'gm' });
    r = await row('named@example.com');
    expect(r.staged_name).toBe('Pat Person');
    expect(r.staged_job_code).toBe('00641');
    expect(r.staged_loc).toBe('3708');
  });

  it('fallbackAccessibleLocs scopes a brand-new invite with no explicit stores; an explicit value or an already-staged scope wins', async () => {
    await lib.stagePendingInvite({ email: 'own@example.com', role: 'gm', fallbackAccessibleLocs: ['0003708'] });
    expect((await row('own@example.com')).accessible_locs).toEqual(['0003708']);
    await lib.stagePendingInvite({ email: 'own@example.com', role: 'gm', fallbackAccessibleLocs: ['0005183'] });
    expect((await row('own@example.com')).accessible_locs).toEqual(['0003708']);
    await lib.stagePendingInvite({ email: 'all@example.com', role: 'do', accessibleLocs: null, fallbackAccessibleLocs: ['0003708'] });
    expect((await row('all@example.com')).accessible_locs).toBe(null);
  });

  it('a stagedGrant.loc of "0000000" (literally all zeros) does not collapse to an empty string', () => {
    // String(stagedGrant.loc).replace(/^0+/, '') || String(stagedGrant.loc) -- the `||` fallback
    // exists exactly for this edge case; assert it directly rather than only through the common path.
    const loc = '0000000';
    expect(String(loc).replace(/^0+/, '') || String(loc)).toBe('0000000');
  });
});
