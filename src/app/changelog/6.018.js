// @ts-nocheck
export default {version:'6.018', date:'2026-12-09', changes:[
  'Startup performance: deduped Supabase auth round trips. A live browser trace showed 463 ' +
  'Supabase requests / 28.5s wall time at app startup; src/lib/supabase.js was calling ' +
  '`supabase.auth.getUser()` independently at 47 separate call sites -- every save/load function ' +
  'that needed the signed-in user\'s id paid its own real network round trip instead of sharing ' +
  'one resolved value (unlike getSession(), getUser() is not a local cache read). Added ' +
  'getCachedUser()/getCachedUserId(), one memoized resolver all 47 call sites now go through: ' +
  'concurrent same-tick callers share one in-flight request, and the resolved id is reused for ' +
  'the rest of the session. Wired to supabase.auth.onAuthStateChange() so a real identity change ' +
  '(sign-out, or a different user signing in on the same page load -- a shared device, or the ' +
  'owner\'s own multi-account testing) invalidates the cache correctly rather than ever serving a ' +
  'stale/wrong user\'s id -- this was treated as the load-bearing correctness requirement, not a ' +
  'perf nit, and is the main thing the new tests exercise. loadUserSetting/loadUserSettings (the ' +
  'existing 4-key T2 batch) and every other save/load function route through the same cache now, ' +
  'so two call sites firing in the same tick (e.g. the T2 batch + any individual loadUserSetting ' +
  'call) collapse to ONE auth round trip between them, not two -- extending the batching win ' +
  'v5.479 proved for the narrower user_settings-select case to the auth call itself, which is ' +
  'the one every one of those functions was ALSO paying independently. 15 new tests ' +
  '(dispatch-auth-getuser-dedup-2026-12-09.test.js), including a direct test of the sign-out/' +
  'sign-in-as-a-different-user sequence and a source-inspection guard that fails if a future edit ' +
  'reintroduces a raw auth.getUser() call site outside the resolver.',
]}
