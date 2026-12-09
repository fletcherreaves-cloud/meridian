// @ts-nocheck
export default {version:'6.017', date:'2026-12-09', changes:[
  'Test fix: src/__tests__/sage-client.test.js was directly mutating `import.meta.env.' +
  'VITE_SUPABASE_URL` in two beforeEach blocks (including blanking it to \'\' in one test) with ' +
  'no afterEach ever restoring it. vitest reuses a worker process across test files, and ' +
  'import.meta.env is shared process-wide state -- not something vitest\'s module isolation ' +
  'resets between files -- so a leftover mutated value could leak into whichever test file runs ' +
  'next in the same worker. Every other test file in the suite that stubs this same var already ' +
  'uses vi.stubEnv (restorable), making this file the one outlier doing a raw, unrestored write. ' +
  'Fixed by switching both beforeEach blocks to vi.stubEnv (matching the repo\'s established ' +
  'convention) plus a real afterEach calling vi.unstubAllEnvs(). Currently latent, not a live ' +
  'failure -- nearly every other file re-stubs its own expected value at setup time, which ' +
  'happened to paper over the leak -- but it was a real test-order-dependent fragility bug, the ' +
  'kind that produces a confusing failure only when a new test is added or file order changes. ' +
  'Full suite: 1089/1089 files, 10320/10320 tests passing before and after.',
]}
