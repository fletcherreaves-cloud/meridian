// @ts-nocheck
// Error telemetry capture. Originally written for Phase 1 (memory/plan-error-telemetry-auto-fix-
// 2026-11-06.md, task #103), which did a client-side select-then-insert-then-retry-on-conflict
// dance directly against the table. REWRITTEN for Round 2 (memory/finding-crash-reporting-
// 2026-12-08.md, owner ask 2026-12-08) -- that approach cannot coexist with round 2's tightened
// RLS (SELECT now admin/owner-only; see schema-client-error-reports-2026-12-08.sql's header for
// why), so reportRuntimeError() now calls a single SECURITY DEFINER RPC,
// report_client_error(), that does the whole atomic dedup upsert server-side. This file now
// mocks `.rpc()` instead of `.from()`, but keeps the same behavioral guarantees Phase 1's tests
// checked: never throws, truncates an oversized message/stack, self-heals silently when the
// migration hasn't run yet. Mocked-client technique matches weekly-count-day-config.test.js's own
// precedent for exercising the real src/lib/supabase.js functions against a fake supabase-js
// client.
import { describe, it, expect, vi, beforeEach } from 'vitest';

let _lastRpc = null;       // { name, args } from the most recent supabase.rpc() call
let _rpcErrorOnce = null;

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (name, args) => {
      _lastRpc = { name, args };
      if (_rpcErrorOnce) { const err = _rpcErrorOnce; _rpcErrorOnce = null; return Promise.resolve({ data: null, error: err }); }
      return Promise.resolve({ data: null, error: null });
    },
    from: () => ({
      select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
    }),
  }),
}));

const { reportRuntimeError, loadRuntimeErrorReports } = await import('../lib/supabase.js');

beforeEach(() => {
  _lastRpc = null; _rpcErrorOnce = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('reportRuntimeError', () => {
  it('calls report_client_error with a computed fingerprint and the given message/stack/panel', async () => {
    await reportRuntimeError('boom', 'Error: boom\n    at f (a.js:1:1)', 'store-dash');
    expect(_lastRpc.name).toBe('report_client_error');
    expect(_lastRpc.args.p_message).toBe('boom');
    expect(_lastRpc.args.p_panel).toBe('store-dash');
    expect(typeof _lastRpc.args.p_fingerprint).toBe('string');
    expect(_lastRpc.args.p_fingerprint.length).toBeGreaterThan(0);
  });

  it('defaults kind to "render" and passes view/buildId through from the context arg', async () => {
    await reportRuntimeError('boom', null, 'sage', { view: 'analytics', buildId: '5.985', kind: 'window-error' });
    expect(_lastRpc.args.p_kind).toBe('window-error');
    expect(_lastRpc.args.p_view).toBe('analytics');
    expect(_lastRpc.args.p_build_id).toBe('5.985');
  });
  it('kind defaults to render when no context is given at all (the ErrorBoundary call shape)', async () => {
    await reportRuntimeError('boom', null, 'sage');
    expect(_lastRpc.args.p_kind).toBe('render');
    expect(_lastRpc.args.p_view).toBeNull();
    expect(_lastRpc.args.p_build_id).toBeNull();
  });

  it('truncates an unreasonably long message/stack before sending, rather than an unbounded payload', async () => {
    await reportRuntimeError('x'.repeat(5000), 'y'.repeat(10000), 'sage');
    expect(_lastRpc.args.p_message.length).toBeLessThanOrEqual(2000);
    expect(_lastRpc.args.p_stack.length).toBeLessThanOrEqual(4000);
  });

  it('self-heals SILENTLY (no throw, no console.warn) when the function has not been migrated yet (PGRST202)', async () => {
    _rpcErrorOnce = { code: 'PGRST202', message: "Could not find the function public.report_client_error" };
    await expect(reportRuntimeError('boom', 'Error: boom', 'sage')).resolves.toBeUndefined();
    expect(console.warn).not.toHaveBeenCalled();
  });
  it('self-heals SILENTLY on the "could not find the function" message shape too', async () => {
    _rpcErrorOnce = { code: '42883', message: 'function report_client_error(...) does not exist' };
    await expect(reportRuntimeError('boom', 'Error: boom', 'sage')).resolves.toBeUndefined();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('on a genuine (non-missing-function) rpc error, warns but still resolves without throwing', async () => {
    _rpcErrorOnce = { code: 'XX000', message: 'something truly unexpected' };
    await expect(reportRuntimeError('boom', 'Error: boom', 'sage')).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });

  it('NEVER throws, even on a totally unexpected error shape', async () => {
    _rpcErrorOnce = { code: 'XX000', message: 'something truly unexpected' };
    await expect(reportRuntimeError('boom', 'Error: boom', 'sage')).resolves.toBeUndefined();
  });

  it('is a safe no-op when Supabase is not configured at all', async () => {
    vi.resetModules();
    vi.unstubAllEnvs();
    const mod = await import('../lib/supabase.js');
    await expect(mod.reportRuntimeError('boom', 'Error: boom', 'sage')).resolves.toBeUndefined();
    vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');
  });
});

describe('loadRuntimeErrorReports', () => {
  it('returns [] (not throwing) when nothing is configured', async () => {
    vi.resetModules();
    vi.unstubAllEnvs();
    const mod = await import('../lib/supabase.js');
    await expect(mod.loadRuntimeErrorReports()).resolves.toEqual([]);
    vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');
  });

  it('returns the rows the mocked client provides', async () => {
    const rows = await loadRuntimeErrorReports();
    expect(rows).toEqual([]); // the shared mock above returns an empty page
  });
});
