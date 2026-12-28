// @ts-nocheck
// Time Off notification dispatch (2026-12-06, follow-on to the Profile screen's two stubs) --
// covers the real pieces built in src/lib/supabase.js:
//   - notifyTimeOffEvent(): a personal, ONE-recipient app_notifications insert (target_user_ids).
//     Originally in-app-bell-only (notify_push/notify_email both false); both flipped true in the
//     2026-12-07 push + email delivery dispatches -- see TimeOffProfileScreen's own header comment
//     in src/views/time-off.js for exactly what's real now and what's still deferred/gated.
//   - decideTimeOffRequest(): now also notifies the REQUESTER on approve/deny, reading person_id
//     off the row itself (never a caller-supplied value).
//   - loadAppNotifications()/countUnreadAppNotifications()'s new `forUserId` filter, backed by
//     src/engine/app-notifications.js's isNotificationForUser() (unit-tested in isolation there;
//     this file proves the Supabase-facing wrapper actually applies it end to end).
//
// Driven through the REAL src/lib/supabase.js against the in-memory fake backend this repo
// already built for Time Off (src/test-utils/fake-time-off-supabase.js, used by
// time-off-e2e-harness.test.js/time-off-stress.test.js) -- same "run the real code against a
// fake Postgres, not a hand-mocked function" convention, so this can't drift from what
// notifyTimeOffEvent/decideTimeOffRequest actually do.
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

const NOW = '2026-12-06T18:00:00.000Z';
let lib;

beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => NOW });
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });

beforeEach(() => {
  H.backend.reset({});
  H.backend.setNow(() => NOW);
  H.backend.setUid('actor-1');
});

describe('notifyTimeOffEvent', () => {
  // notify_push flipped true 2026-12-07 (push delivery dispatch); notify_email flipped true the
  // same day in a follow-on dispatch -- see notifyTimeOffEvent()'s own header comment in
  // src/lib/supabase.js for why both are the real per-recipient-preference behavior and not a
  // shortcut past it: the recipient's own saved push/email toggles can only be read server-side
  // (send-push/index.ts, service-role), never from the caller of this function, so
  // `notify_push/notify_email: true` here means "wants this channel IF enabled," not "always
  // sends regardless." (The email SEND itself is additionally gated to the owner's own address
  // only, server-side in send-push/index.ts, until other users are live -- that gate doesn't
  // change what this row records.)
  it('inserts a target_user_ids row, bell + push + email, of type time_off', async () => {
    const res = await lib.notifyTimeOffEvent({ userId: 'requester-1', loc: '3708', title: 'Time off request approved', detail: '2026-12-10' });
    expect(res.saved).toBe(1);
    const rows = H.backend.table('app_notifications');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'time_off', title: 'Time off request approved', detail: '2026-12-10', loc: '3708',
      target_user_ids: ['requester-1'], notify_push: true, notify_email: true, link: 'time-off',
    });
  });

  it('is a safe no-op with no userId or no title, never throwing', async () => {
    await expect(lib.notifyTimeOffEvent({ title: 'x' })).resolves.toEqual({ saved: 0 });
    await expect(lib.notifyTimeOffEvent({ userId: 'u1' })).resolves.toEqual({ saved: 0 });
    expect(H.backend.table('app_notifications')).toHaveLength(0);
  });
});

describe('decideTimeOffRequest -- notifies the requester', () => {
  async function seedRequest(overrides = {}) {
    // enforce_time_off_balance()'s fake model (checked for real against the live trigger
    // elsewhere -- see time-off-e2e-harness.test.js's own drift guard) needs a real balance row
    // to book against once the status flips to 'approved', same as the live DB would.
    await H.backend.client.from('time_off_balances').insert({
      person_id: 'requester-1', loc: '3708', bucket: 'vacation', year: 2026,
      granted_days: 10, carried_in_days: 0, adjusted_days: 0, used_days: 0,
    });
    const { data } = await H.backend.client.from('time_off_requests').insert({
      person_id: 'requester-1', loc: '3708', bucket: 'vacation', status: 'pending',
      start_date: '2026-12-10', end_date: '2026-12-11', days_requested: 2, ...overrides,
    }).select('id').single();
    return data.id;
  }

  it('approve notifies the requester, carrying the real dates and the request\'s own loc', async () => {
    const id = await seedRequest();
    const { error } = await lib.decideTimeOffRequest({ id, status: 'approved' });
    expect(error).toBeNull();
    const notifs = H.backend.table('app_notifications');
    expect(notifs).toHaveLength(1);
    expect(notifs[0].target_user_ids).toEqual(['requester-1']);
    expect(notifs[0].title).toBe('Your time off was approved!');
    // The real dates, now written for people ("Dec 10 – Dec 11, 2026", timeOffNoticeDetail, 2026-12-21).
    expect(notifs[0].detail).toMatch(/Dec 10.*2026/);
    expect(notifs[0].loc).toBe('3708');
  });

  it('deny also notifies the requester, folding in the approver\'s comment', async () => {
    const id = await seedRequest();
    await lib.decideTimeOffRequest({ id, status: 'denied', comment: 'Blackout week' });
    const notifs = H.backend.table('app_notifications');
    expect(notifs[0].title).toBe('Your time off request was denied');
    expect(notifs[0].detail).toContain('Blackout week');
  });

  it('never throws, returns an error and inserts nothing when the request row does not exist (the DB update matches no row; since 2026-12-20 that is reported, not treated as success)', async () => {
    const { error } = await lib.decideTimeOffRequest({ id: 'does-not-exist', status: 'approved' });
    expect(error).toMatch(/not changed/);
    expect(H.backend.table('app_notifications')).toHaveLength(0);
  });
});

describe('loadAppNotifications / countUnreadAppNotifications -- forUserId filter', () => {
  beforeEach(async () => {
    H.backend.setUid(null);
    await H.backend.client.from('app_notifications').insert([
      { type: 'movers_down', title: 'Store X sales down', target_user_ids: null, created_at: NOW },
      { type: 'time_off', title: 'For requester-1 only', target_user_ids: ['requester-1'], created_at: NOW },
      { type: 'time_off', title: 'For someone-else only', target_user_ids: ['someone-else'], created_at: NOW },
    ]);
  });

  it('with no forUserId, returns every row -- unchanged pre-dispatch behavior', async () => {
    // countUnreadAppNotifications() with NO forUserId still uses the original head:true exact-
    // count query shape (untouched by this dispatch), which this repo's fake backend doesn't
    // model -- that code path is covered by eom-count-notification-bell.test.js's real-component
    // render instead. This test sticks to loadAppNotifications(), which the fake backend does
    // model fully.
    const rows = await lib.loadAppNotifications({ limit: 20 });
    expect(rows.map(r => r.title).sort()).toEqual(['For requester-1 only', 'For someone-else only', 'Store X sales down']);
  });

  it('with forUserId, hides a row targeted at someone else but keeps broadcast + own-targeted rows', async () => {
    const rows = await lib.loadAppNotifications({ limit: 20, forUserId: 'requester-1' });
    expect(rows.map(r => r.title).sort()).toEqual(['For requester-1 only', 'Store X sales down']);
    expect(await lib.countUnreadAppNotifications('requester-1')).toBe(2);
  });

  it('a viewer with no targeted rows at all still sees every broadcast row', async () => {
    const rows = await lib.loadAppNotifications({ limit: 20, forUserId: 'nobody-in-particular' });
    expect(rows.map(r => r.title)).toEqual(['Store X sales down']);
    expect(await lib.countUnreadAppNotifications('nobody-in-particular')).toBe(1);
  });
});
