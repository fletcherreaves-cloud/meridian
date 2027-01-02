// @ts-nocheck
// Dispatch 2026-12-09: a live browser trace showed 463 Supabase requests / 28.5s at app
// startup. Root cause: `supabase.auth.getUser()` was called independently at ~47 separate call
// sites in src/lib/supabase.js, each a real network round trip, even though nearly all of them
// resolve to the same signed-in user within one page load.
//
// getCachedUser()/getCachedUserId() (src/lib/supabase.js) are the one shared resolver every
// one of those 47 call sites now goes through: the first caller in a tick fires the real
// auth.getUser() request, concurrent same-tick callers share its in-flight promise, and once
// resolved the id is reused for the rest of the session — until a real identity change
// (sign-out, or a different user signing in) invalidates it via `onAuthStateChange`.
//
// Mocked-client technique matches dispatch-load-user-settings-batch-2026-09-23.test.js's own
// precedent (vi.stubEnv + a fake createClient), exercising the REAL exported functions against
// a real fake Postgrest/auth chain, not a reimplementation of their logic.
import { describe, it, expect, vi, beforeEach } from 'vitest';

let _mockUser = { id: 'user-1', email: 'user1@example.com' };
let _authCalls = 0;
let _authStateCb = null; // the real app's subscribed onAuthStateChange callback, captured so
                          // tests can fire SIGNED_OUT/SIGNED_IN/TOKEN_REFRESHED events directly
let _mockRows = [];
let _lastQuery = null;

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: () => {
        _authCalls++;
        return Promise.resolve({ data: { user: _mockUser }, error: null });
      },
      onAuthStateChange: (cb) => {
        _authStateCb = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
    from: (table) => ({
      upsert: () => Promise.resolve({ data: null, error: null }),
      select: (cols) => ({
        eq: (col, val) => ({
          eq: (col2, val2) => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
          in: (col2, vals) => {
            _lastQuery = { table, cols, eqCol: col, eqVal: val, inCol: col2, inVals: vals };
            return Promise.resolve({ data: _mockRows, error: null });
          },
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
  }),
}));

const supaMod = await import('../lib/supabase.js');
const { getCachedUser, getCachedUserId, loadUserSettings, saveUserSetting, loadUserSetting, _resetCachedUserForTests } = supaMod;

beforeEach(() => {
  _mockUser = { id: 'user-1', email: 'user1@example.com' };
  _authCalls = 0;
  _authStateCb = null;
  _mockRows = [];
  _lastQuery = null;
  _resetCachedUserForTests();
});

describe('getCachedUserId / getCachedUser — concurrent dedup', () => {
  it('N concurrent callers in the same tick share exactly ONE auth.getUser() call', async () => {
    const results = await Promise.all([
      getCachedUserId(), getCachedUserId(), getCachedUserId(), getCachedUserId(), getCachedUserId(),
    ]);
    expect(_authCalls).toBe(1);
    expect(results).toEqual(['user-1', 'user-1', 'user-1', 'user-1', 'user-1']);
  });

  it('a later call after resolution reuses the cache — still just ONE real call total', async () => {
    await getCachedUserId();
    await getCachedUserId();
    await getCachedUserId();
    expect(_authCalls).toBe(1);
  });

  it('getCachedUser() returns the full user object, not just the id', async () => {
    const user = await getCachedUser();
    expect(user).toEqual({ id: 'user-1', email: 'user1@example.com' });
    expect(_authCalls).toBe(1);
  });

  it('a failed resolution is not cached as "signed out" — the next caller retries', async () => {
    const realGetUser = (await import('../lib/supabase.js')).supabase.auth.getUser;
    let first = true;
    (await import('../lib/supabase.js')).supabase.auth.getUser = () => {
      _authCalls++;
      if (first) { first = false; return Promise.resolve({ data: { user: null }, error: { message: 'boom' } }); }
      return Promise.resolve({ data: { user: _mockUser }, error: null });
    };
    const r1 = await getCachedUserId();
    expect(r1).toBeNull();
    const r2 = await getCachedUserId();
    expect(r2).toBe('user-1');
    expect(_authCalls).toBe(2); // retried — the error wasn't cached as a resolved "no user"
    (await import('../lib/supabase.js')).supabase.auth.getUser = realGetUser;
  });
});

describe('getCachedUserId / getCachedUser — auth-state invalidation (the correctness-critical case)', () => {
  it('SIGNED_OUT clears the cache — the next call re-resolves for real', async () => {
    expect(await getCachedUserId()).toBe('user-1');
    expect(_authCalls).toBe(1);
    expect(_authStateCb).toBeTruthy();
    _authStateCb('SIGNED_OUT', null);
    expect(await getCachedUserId()).toBe('user-1'); // same mock user, but...
    expect(_authCalls).toBe(2); // ...it had to be re-fetched, not served stale
  });

  it('sign-out then sign-in-as-a-DIFFERENT-user never serves the previous user\'s cached id', async () => {
    // First user resolves and is cached.
    expect(await getCachedUserId()).toBe('user-1');
    expect(_authCalls).toBe(1);

    // Real sign-out.
    _authStateCb('SIGNED_OUT', null);

    // A different user signs in on the same page load (shared device / multi-account testing).
    _mockUser = { id: 'user-2', email: 'user2@example.com' };
    _authStateCb('SIGNED_IN', { user: _mockUser });

    const id = await getCachedUserId();
    expect(id).toBe('user-2'); // NEVER 'user-1' — this is the security-relevant case
    expect(_authCalls).toBe(2);
  });

  it('TOKEN_REFRESHED for the SAME user is a no-op — cache is kept, no re-fetch', async () => {
    expect(await getCachedUserId()).toBe('user-1');
    expect(_authCalls).toBe(1);
    _authStateCb('TOKEN_REFRESHED', { user: { id: 'user-1' } });
    expect(await getCachedUserId()).toBe('user-1');
    expect(_authCalls).toBe(1); // no new network call — same user, cache stayed valid
  });

  it('SIGNED_IN that resolves to a DIFFERENT id than cached invalidates, even with no prior SIGNED_OUT', async () => {
    expect(await getCachedUserId()).toBe('user-1');
    expect(_authCalls).toBe(1);
    _mockUser = { id: 'user-2', email: 'user2@example.com' };
    _authStateCb('SIGNED_IN', { user: { id: 'user-2' } });
    const id = await getCachedUserId();
    expect(id).toBe('user-2');
    expect(_authCalls).toBe(2);
  });

  it('TOKEN_REFRESHED that resolves to a DIFFERENT id than cached also invalidates', async () => {
    expect(await getCachedUserId()).toBe('user-1');
    _mockUser = { id: 'user-2', email: 'user2@example.com' };
    _authStateCb('TOKEN_REFRESHED', { user: { id: 'user-2' } });
    expect(await getCachedUserId()).toBe('user-2');
    expect(_authCalls).toBe(2);
  });

  it('a session-less SIGNED_IN/TOKEN_REFRESHED event does not crash and is treated as "no user"', async () => {
    expect(await getCachedUserId()).toBe('user-1');
    expect(() => _authStateCb('TOKEN_REFRESHED', null)).not.toThrow();
    // null session's id (null) differs from the cached 'user-1', so this invalidates —
    // correct conservative behavior (never risk serving a stale id across an ambiguous event).
    const id = await getCachedUserId();
    expect(id).toBe('user-1'); // re-resolved against the mock client, which still has user-1
    expect(_authCalls).toBe(2);
  });
});

describe('existing call sites behave identically after migration (same data read/written)', () => {
  it('loadUserSettings still makes exactly ONE auth round trip (now via the shared cache) and ONE query', async () => {
    _mockRows = [{ key: 'a', value: 1 }, { key: 'b', value: 2 }];
    const r = await loadUserSettings(['a', 'b', 'c']);
    expect(_authCalls).toBe(1);
    expect(r.a).toBe(1);
    expect(r.b).toBe(2);
    expect('c' in r).toBe(false);
    expect(_lastQuery.table).toBe('user_settings');
    expect(_lastQuery.inVals).toEqual(['a', 'b', 'c']);
    expect(_lastQuery.eqVal).toBe('user-1');
  });

  it('loadUserSettings + loadUserSetting fired together (same tick) now share ONE auth call total, not two', async () => {
    _mockRows = [{ key: 'a', value: 1 }];
    const [batch, single] = await Promise.all([
      loadUserSettings(['a']),
      loadUserSetting('a'),
    ]);
    expect(_authCalls).toBe(1); // the real win: both routes to user_settings share the cached id
    expect(batch.a).toBe(1);
  });

  it('saveUserSetting still no-ops when there is no signed-in user', async () => {
    _mockUser = null;
    await expect(saveUserSetting('k', 1)).resolves.toBe(false);   // false = nothing was saved, so a screen can say so
  });

  it('loadUserSetting still resolves null when there is no signed-in user, without throwing', async () => {
    _mockUser = null;
    const r = await loadUserSetting('k');
    expect(r).toBeNull();
  });
});

describe('source-inspection: no raw auth.getUser() call sites remain outside the resolver itself', () => {
  it('every call site in src/lib/supabase.js routes through getCachedUser/getCachedUserId', async () => {
    const { readFileSync } = await import('fs');
    const src = readFileSync('src/lib/supabase.js', 'utf8');
    const lines = src.split('\n');
    const offenders = [];
    lines.forEach((line, i) => {
      const code = line.split('//')[0]; // strip trailing/whole-line comments before checking
      if (/auth\.getUser\(\)/.test(code) && !/_cachedUserPromise = supabase\.auth\.getUser\(\)/.test(code)) {
        offenders.push(`${i + 1}: ${line.trim()}`);
      }
    });
    expect(offenders, `found un-migrated auth.getUser() call site(s):\n${offenders.join('\n')}`).toEqual([]);
  });
});
