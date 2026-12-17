// @ts-nocheck
// "Third check" card 10 -- the bell badge's count query. countUnreadAppNotifications() used to be
// a blind head-count of every unread tenant row; the dropdown filtered by target_user_ids and by
// the panel each row deep-links into, so the badge ("99+") and the list disagreed. It now takes
// the bell's own row predicate and counts only what that viewer can open.
//
// Runs the REAL loader in src/lib/supabase.js against a fake client (same pattern as
// dispatch-qsr-act-summary-rollup-tail-fill-2026-12-15.test.js).
import { describe, it, expect, beforeEach, vi } from 'vitest';

const fake = { rows: [], headCalls: 0, rowCalls: 0, selectedCols: null };
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) },
    from(table) {
      const state = { head: false };
      const chain = {
        select(cols, opts) { if (opts && opts.head) state.head = true; else fake.selectedCols = cols; return chain; },
        is() { return chain; },
        limit() { return chain; },
        order() { return chain; },
        then(resolve) {
          if (table !== 'app_notifications') return resolve({ data: [], error: null, count: 0 });
          if (state.head) { fake.headCalls++; return resolve({ count: fake.rows.length, error: null }); }
          fake.rowCalls++;
          return resolve({ data: fake.rows, error: null });
        },
      };
      return chain;
    },
  }),
}));

let countUnreadAppNotifications;
beforeEach(async () => {
  vi.resetModules();
  fake.rows = []; fake.headCalls = 0; fake.rowCalls = 0; fake.selectedCols = null;
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  ({ countUnreadAppNotifications } = await import('../lib/supabase.js'));
});

// The shape measured live 2026-12-15 (service-role read): 13 panel_ownership broadcasts aimed at
// admin/owner/vp/do roles, 9 personal Time Off rows (target_user_ids), and a few link-bearing ones.
const rows = () => [
  ...Array.from({ length: 13 }, (_, i) => ({ id: 'po' + i, type: 'panel_ownership', link: null, target_user_ids: null })),
  ...Array.from({ length: 9 }, (_, i) => ({ id: 'to' + i, type: 'time_off', link: 'time-off', target_user_ids: ['someone-else'] })),
  { id: 'fd', type: 'forecast-drift', link: 'projections', target_user_ids: null },
  { id: 'md', type: 'movers_down', link: 'analytics', target_user_ids: null },
];
// A GM-ish predicate: sees projections + analytics, not the (linkless) panel_ownership rows.
const gmVisible = r => ['projections', 'analytics'].includes(r.link);

describe('countUnreadAppNotifications', () => {
  it('no user and no predicate: unchanged fast path (one head-count, no rows read)', async () => {
    fake.rows = rows();
    expect(await countUnreadAppNotifications()).toBe(24);
    expect(fake.headCalls).toBe(1);
    expect(fake.rowCalls).toBe(0);
  });

  it('with the bell\'s predicate: counts only rows this viewer can see (24 unread in the table -> 2 for the GM)', async () => {
    fake.rows = rows();
    expect(await countUnreadAppNotifications('me', { isVisible: gmVisible })).toBe(2);
    expect(fake.headCalls).toBe(0);
  });

  it('target_user_ids narrowing still applies: a row aimed at someone else never counts for me, does for them', async () => {
    fake.rows = rows();
    expect(await countUnreadAppNotifications('me', { isVisible: r => r.link === 'time-off' })).toBe(0);
    expect(await countUnreadAppNotifications('someone-else', { isVisible: r => r.link === 'time-off' })).toBe(9);
  });

  it('a predicate with no user id still filters (a signed-out/bypassed session must not fall back to the blind count)', async () => {
    fake.rows = rows();
    expect(await countUnreadAppNotifications(null, { isVisible: gmVisible })).toBe(2);
  });

  it('reads only the columns the filters and the dedupe need (the 60s poll stays light)', async () => {
    fake.rows = rows();
    await countUnreadAppNotifications('me', { isVisible: gmVisible });
    expect(fake.selectedCols).toBe('id,type,link,target_user_ids,loc,resolve_key,created_at');
  });
});
