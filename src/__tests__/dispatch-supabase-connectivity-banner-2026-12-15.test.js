// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask (2026-12-15): a banner every signed-in user sees, automatically, whenever Supabase
// itself is genuinely unreachable -- not a per-stream staleness check, not the admin-authored
// bulletin, and not the existing 30-min server-side heartbeat (src/engine/supabase-health.js),
// which nothing renders live for a user. See src/lib/connectivity.js's header for the full
// design rationale.
//
// This suite is split into three tiers, matching CLAUDE.md's "would this verification still
// pass if the change were reverted" rule (an engine-only test can't tell "fixed" from "fixed but
// never wired into the real call site"):
//   1. Pure classification (isConnectivityFailure) -- the part most likely to false-positive if
//      done carelessly, so every one of the task's three explicit exclusions (empty/RLS result,
//      auth state, permanent schema mismatch) gets its own case, not just the "happy path."
//   2. The passive/active state machine in isolation (recordConnectivityFailure/Success,
//      recordPingResult, the rolling window) -- deterministic, no React, no network.
//   3. The REAL call site: src/lib/supabase.js's _fetchPageWithRetry, driven through a real
//      exported loader (loadQsrRawItemDetail / loadQsrFob) against a mocked Supabase client --
//      same convention dispatch-218-fetchall-retry.test.js and paged-parallel-count-fallback.test.js
//      already use for this exact internal (unexported) choke point. Without this tier, deleting
//      the two lines that actually call recordConnectivityFailure/Success from supabase.js would
//      leave every assertion in tiers 1-2 passing.
//   4. The React hook (useSupabaseConnectivity) against a mocked health-check client, proving the
//      active ping half independently flips the same shared state.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── Tier 1: pure classification ──────────────────────────────────────────────────────────────
import {
  isConnectivityFailure, recordConnectivityFailure, recordConnectivitySuccess, recordPingResult,
  getConnectivityState, onConnectivityChange, _resetConnectivityForTests,
  PASSIVE_FAILURE_THRESHOLD, PASSIVE_WINDOW_MS, ACTIVE_FAILURE_THRESHOLD, ACTIVE_PING_RECHECK_MS,
} from '../lib/connectivity.js';

describe('isConnectivityFailure — the three things this must NEVER call "down"', () => {
  it('no error at all (a legitimate empty/RLS-scoped result) is not a connectivity failure', () => {
    expect(isConnectivityFailure(null)).toBe(false);
    expect(isConnectivityFailure(undefined)).toBe(false);
  });

  it('an expected auth state (401/403, JWT expired/invalid) is not a connectivity failure', () => {
    expect(isConnectivityFailure({ status: 401, message: 'Unauthorized' })).toBe(false);
    expect(isConnectivityFailure({ status: 403, message: 'Forbidden' })).toBe(false);
    expect(isConnectivityFailure({ code: 'PGRST301', message: 'JWT expired' })).toBe(false);
    expect(isConnectivityFailure({ code: 'PGRST302', message: 'JWT not yet valid' })).toBe(false);
    expect(isConnectivityFailure({ message: 'invalid JWT' })).toBe(false);
    expect(isConnectivityFailure({ message: 'No API key found in request' })).toBe(false);
  });

  it('an RLS denial (insufficient_privilege) is an answer, not silence -- not a connectivity failure', () => {
    expect(isConnectivityFailure({ code: '42501', message: 'permission denied for table foo' })).toBe(false);
  });

  it('a permanent schema mismatch (bad column, missing table) is not a connectivity failure -- retrying/pinging again will never fix it', () => {
    expect(isConnectivityFailure({ code: '42703', message: 'column "foo" does not exist' })).toBe(false);
    expect(isConnectivityFailure({ code: '42P01', message: 'relation "bar" does not exist' })).toBe(false);
    expect(isConnectivityFailure({ code: 'PGRST205', message: "Could not find the table 'public.foo'" })).toBe(false);
  });

  it('a client-side timeout (no .code, no .status -- this file\'s own synthetic shape) IS a connectivity failure', () => {
    expect(isConnectivityFailure({ message: 'page fetch timed out after 30000ms' })).toBe(true);
  });

  it('a raw network-level failure (no .code, no .status) IS a connectivity failure', () => {
    expect(isConnectivityFailure({ message: 'network error' })).toBe(true);
    expect(isConnectivityFailure(new Error('Failed to fetch'))).toBe(true);
  });

  it('a 5xx / gateway-style failure IS a connectivity failure -- the exact 2026-12-11 Cloudflare 522 shape', () => {
    expect(isConnectivityFailure({ status: 503, message: 'Service Unavailable' })).toBe(true);
    expect(isConnectivityFailure({ status: 522, message: 'Connection timed out' })).toBe(true);
  });

  it('an unrecognized error code (not one of the known safe exclusions) defaults to a connectivity failure, same bias _isRetryablePageError already uses', () => {
    expect(isConnectivityFailure({ code: '23505', message: 'duplicate key value' })).toBe(true);
  });
});

// ── Tier 2: the passive/active state machine ─────────────────────────────────────────────────
describe('passive failure counter', () => {
  beforeEach(() => { _resetConnectivityForTests(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-15T12:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('stays up below the threshold', () => {
    for (let i = 0; i < PASSIVE_FAILURE_THRESHOLD - 1; i++) recordConnectivityFailure();
    expect(getConnectivityState().down).toBe(false);
  });

  it('flips down once the threshold is reached within the window', () => {
    const seen = [];
    const unsub = onConnectivityChange(s => seen.push(s.down));
    for (let i = 0; i < PASSIVE_FAILURE_THRESHOLD; i++) recordConnectivityFailure();
    expect(getConnectivityState().down).toBe(true);
    expect(getConnectivityState().reason).toBe('passive');
    expect(seen).toEqual([true]); // the change listener fires on the TRANSITION only, once
    unsub();
  });

  it('old failures age out of the rolling window and stop counting', () => {
    recordConnectivityFailure();
    recordConnectivityFailure();
    vi.advanceTimersByTime(PASSIVE_WINDOW_MS + 1000); // let both age out
    recordConnectivityFailure(); // only 1 failure left inside the window now
    expect(getConnectivityState().down).toBe(false);
  });

  it('a real success clears a passive-triggered down state immediately', () => {
    for (let i = 0; i < PASSIVE_FAILURE_THRESHOLD; i++) recordConnectivityFailure();
    expect(getConnectivityState().down).toBe(true);
    recordConnectivitySuccess();
    expect(getConnectivityState().down).toBe(false);
    expect(getConnectivityState().reason).toBe(null);
  });
});

describe('active ping counter (recordPingResult)', () => {
  beforeEach(() => { _resetConnectivityForTests(); });

  it('a single unreachable ping is not enough on its own', () => {
    recordPingResult({ status: 'unreachable' });
    expect(getConnectivityState().down).toBe(false);
  });

  it('consecutive unreachable pings reach the threshold and flip down', () => {
    for (let i = 0; i < ACTIVE_FAILURE_THRESHOLD; i++) recordPingResult({ status: 'unreachable' });
    expect(getConnectivityState().down).toBe(true);
    expect(getConnectivityState().reason).toBe('ping');
  });

  it('"degraded" (slow but answering) is NOT down, and resets the consecutive-failure count', () => {
    recordPingResult({ status: 'unreachable' });
    recordPingResult({ status: 'degraded', latencyMs: 5000 });
    recordPingResult({ status: 'unreachable' }); // only 1 consecutive failure again, below threshold
    expect(getConnectivityState().down).toBe(false);
  });

  it('a healthy ping clears a ping-triggered down state', () => {
    for (let i = 0; i < ACTIVE_FAILURE_THRESHOLD; i++) recordPingResult({ status: 'unreachable' });
    expect(getConnectivityState().down).toBe(true);
    recordPingResult({ status: 'healthy', latencyMs: 120 });
    expect(getConnectivityState().down).toBe(false);
  });
});

// ── Tier 3: the real call site (src/lib/supabase.js's _fetchPageWithRetry) ──────────────────
// Same mocking convention as dispatch-218-fetchall-retry.test.js / paged-parallel-count-fallback
// .test.js: drive the internal, unexported _fetchPageWithRetry/fetchAll/_pagedParallel choke
// point through a real exported loader against a mocked @supabase/supabase-js client, since
// there is no other way to force a deterministic page failure.
describe('_fetchPageWithRetry is wired to the connectivity signal (real call site, not just the engine)', () => {
  const __fakeConfig = {};
  beforeEach(async () => {
    vi.resetModules();
    _resetConnectivityForTests();
    for (const k of Object.keys(__fakeConfig)) delete __fakeConfig[k];
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from(table) {
          const cfg = __fakeConfig[table];
          return { select() { return this; }, range: cfg.rangeHandler };
        },
      }),
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.doUnmock('@supabase/supabase-js'); });

  function rawItemRow() {
    return { loc: '0010422', period: '2026-08', wrin: '1234567', descr: 'Test Item', item_class: 'FOOD', history: [], updated_at: '2026-08-29T00:00:00.000Z' };
  }

  it('a table that is genuinely unreachable (every page fails with a network-shaped error, forever) flips the shared connectivity state down', async () => {
    const err = { message: 'network error' };
    __fakeConfig.qsr_raw_item_detail = { rangeHandler: async () => ({ data: null, error: err }) };
    const { loadQsrRawItemDetail } = await import('../lib/supabase.js');
    const { getConnectivityState: getState } = await import('../lib/connectivity.js');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = loadQsrRawItemDetail({});
    await vi.runAllTimersAsync();
    await p;
    // MAX_CONSECUTIVE_PAGE_FAILURES (3) page-level attempts, each exhausting retries and ending
    // in a final connectivity-shaped failure -- 3 calls to recordConnectivityFailure, reaching
    // PASSIVE_FAILURE_THRESHOLD (3).
    expect(getState().down).toBe(true);
    expect(getState().reason).toBe('passive');
  });

  it('a permanently-broken query (bad column) does NOT flip connectivity down, even though it also fails every attempt', async () => {
    const err = { code: '42703', message: 'column "foo" does not exist' };
    __fakeConfig.qsr_raw_item_detail = { rangeHandler: async () => ({ data: null, error: err }) };
    const { loadQsrRawItemDetail } = await import('../lib/supabase.js');
    const { getConnectivityState: getState } = await import('../lib/connectivity.js');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = loadQsrRawItemDetail({});
    await vi.runAllTimersAsync();
    await p;
    expect(getState().down).toBe(false);
  });

  it('an auth failure (JWT expired) does NOT flip connectivity down', async () => {
    const err = { code: 'PGRST301', message: 'JWT expired' };
    __fakeConfig.qsr_raw_item_detail = { rangeHandler: async () => ({ data: null, error: err }) };
    const { loadQsrRawItemDetail } = await import('../lib/supabase.js');
    const { getConnectivityState: getState } = await import('../lib/connectivity.js');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = loadQsrRawItemDetail({});
    await vi.runAllTimersAsync();
    await p;
    expect(getState().down).toBe(false);
  });

  it('a real success clears a prior down state immediately, even on a later, separate call', async () => {
    // First: a table that is genuinely unreachable pushes the shared state down.
    const deadErr = { message: 'network error' };
    __fakeConfig.qsr_raw_item_detail = { rangeHandler: async () => ({ data: null, error: deadErr }) };
    const { loadQsrRawItemDetail } = await import('../lib/supabase.js');
    const { getConnectivityState: getState } = await import('../lib/connectivity.js');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let p = loadQsrRawItemDetail({});
    await vi.runAllTimersAsync();
    await p;
    expect(getState().down).toBe(true);

    // Then: the SAME table answers cleanly on a later call (e.g. the outage cleared) -- must
    // clear the down state immediately, same centralized call site.
    __fakeConfig.qsr_raw_item_detail.rangeHandler = async () => ({ data: [rawItemRow()], error: null });
    p = loadQsrRawItemDetail({});
    await vi.runAllTimersAsync();
    await p;
    expect(getState().down).toBe(false);
  });
});

// ── Tier 4: the React hook (active ping half) ────────────────────────────────────────────────
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { useSupabaseConnectivity } from '../lib/connectivity.js';

function makeHealthClient(scriptedResults) {
  let calls = 0;
  return {
    from() {
      return {
        select() { return this; },
        limit() {
          const r = scriptedResults[Math.min(calls, scriptedResults.length - 1)];
          calls++;
          return Promise.resolve(r);
        },
      };
    },
  };
}

function TestHarness({ client }) {
  const down = useSupabaseConnectivity(client);
  return React.createElement('span', { 'data-testid': 'down' }, down ? 'down' : 'up');
}

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

// Same "let already-in-flight promises settle" helper dispatch-update-available-banner-
// 2026-12-08.test.js uses for useUpdateAvailable's identical shape (an effect that kicks off an
// async fetch on mount, not via a timer) -- the FIRST ping fires directly from the effect, not
// from a setTimeout, so there is no timer for runAllTimersAsync/advanceTimersByTimeAsync to run
// until AFTER that first promise chain has already resolved and scheduled one.
function flush() {
  return act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
}

describe('useSupabaseConnectivity — active ping half', () => {
  beforeEach(() => { _resetConnectivityForTests(); });
  afterEach(() => { vi.useRealTimers(); });

  it('pings immediately on mount and stays "up" when the ping succeeds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = makeHealthClient([{ error: null }]);
    const { container } = await mount(React.createElement(TestHarness, { client }));
    await flush();
    expect(container.querySelector('[data-testid="down"]').textContent).toBe('up');
  });

  it('flips to "down" after enough consecutive failed pings, and the SAME hook instance recovers once a later ping succeeds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // ACTIVE_FAILURE_THRESHOLD (2) consecutive unreachable pings, then a healthy one.
    const client = makeHealthClient([
      { error: { message: 'timed out after 10000ms' } },
      { error: { message: 'timed out after 10000ms' } },
      { error: null },
    ]);
    const { container } = await mount(React.createElement(TestHarness, { client }));
    await flush(); // ping #1 (fails) -- below threshold alone, schedules a fast recheck
    expect(container.querySelector('[data-testid="down"]').textContent).toBe('up');

    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_PING_RECHECK_MS); }); // ping #2 (fails) -- reaches the threshold
    expect(container.querySelector('[data-testid="down"]').textContent).toBe('down');

    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_PING_RECHECK_MS); }); // ping #3 (succeeds) -- recovers
    expect(container.querySelector('[data-testid="down"]').textContent).toBe('up');
  });

  it('never pings at all when no client is configured (local-only mode) -- stays "up", never false-flags', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { container } = await mount(React.createElement(TestHarness, { client: null }));
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(container.querySelector('[data-testid="down"]').textContent).toBe('up');
  });
});
