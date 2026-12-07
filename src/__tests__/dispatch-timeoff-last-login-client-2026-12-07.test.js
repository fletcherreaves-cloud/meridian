// @vitest-environment happy-dom
// @ts-nocheck
// Time Off: backlog bl-20 (2026-12-07) -- loadTimeOffLastLogins()'s client wrapper
// (src/lib/supabase.js), driven through the REAL module against a mocked
// supabase.functions.invoke -- same "mock @supabase/supabase-js's createClient + vi.stubEnv,
// import the real lib" convention dispatch-time-off-notifications-2026-12-06.test.js already
// uses, so this can't drift from what loadTimeOffLastLogins actually does. The privileged read
// itself lives server-side in supabase/functions/time-off-last-logins/index.ts (Deno Edge
// Function code, no existing precedent in this repo for testing that directly) -- this file
// covers the client side only: the fail-soft contract loadTimeOffLastLogins promises every
// caller (never throws, never blocks the Users & Balances tab).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

const H = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ functions: { invoke: (...a) => H.invoke(...a) } }),
}));

let lib;
beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(() => { H.invoke.mockReset(); });

describe('loadTimeOffLastLogins', () => {
  it('invokes the time-off-last-logins function and returns its lastLogins map', async () => {
    H.invoke.mockResolvedValueOnce({
      data: { lastLogins: { 'p-1': '2026-12-05T14:23:11.000Z', 'p-2': null } }, error: null,
    });
    const res = await lib.loadTimeOffLastLogins();
    expect(H.invoke).toHaveBeenCalledWith('time-off-last-logins');
    expect(res).toEqual({ 'p-1': '2026-12-05T14:23:11.000Z', 'p-2': null });
  });

  it('fails soft to {} when the function errors (e.g. a non-admin caller\'s server-side 403)', async () => {
    H.invoke.mockResolvedValueOnce({ data: null, error: { message: 'Forbidden' } });
    expect(await lib.loadTimeOffLastLogins()).toEqual({});
  });

  it('fails soft to {} when invoke itself throws (e.g. the function isn\'t deployed yet)', async () => {
    H.invoke.mockRejectedValueOnce(new Error('network error'));
    expect(await lib.loadTimeOffLastLogins()).toEqual({});
  });

  it('fails soft to {} on a malformed/empty success response rather than crashing a consumer', async () => {
    H.invoke.mockResolvedValueOnce({ data: {}, error: null });
    expect(await lib.loadTimeOffLastLogins()).toEqual({});
  });
});
