// @vitest-environment happy-dom
// @ts-nocheck
// Curated Home residual-race fix (2026-12-05) -- follow-up to v5.918's own fix (dispatch
// `src/__tests__/dispatch-curated-home-cloud-race-2026-12-05.test.js`, memory/
// finding-curated-home-race-fix-2026-12-05.md). That fix gated CuratedHomePanel's body on
// `cloudStreamsReady` (App.js's T1+T2 signal) and measured 7/8 fresh-load probe runs converging
// -- its own "What's still open" section named two more races (the standalone loadLaborRows()
// Supabase merge, and T3/fobRows-opsRows-ctrlRows) that `cloudStreamsReady` alone doesn't cover.
// This follow-up found and closed those two PLUS a third (peaksSvcRows, a metric-source.js
// LAZY_FILL_SOURCES entry that loads on a totally separate, consumer-triggered timer) and
// re-measured full convergence (10/10). See memory/
// finding-curated-home-residual-race-fix-2026-12-05.md for the live before/after probe numbers.
//
// This file guards the two new pieces of logic the fix actually added, at their real call
// sites -- not a reimplementation of either:
//   1. `computeCuratedHomeReady` (src/app/App.js) -- the exact AND-composition App.js's render
//      calls to produce CuratedHomePanel's `dataReady` prop. Reverting it back to
//      `cloudStreamsReady` alone (the pre-this-fix behavior) would make test group 1's "any one
//      signal still pending" cases wrongly return true -- this is the "would this verification
//      still pass if the change were reverted?" bar, applied to the composition itself.
//   2. `onLazyFillSettled` (src/engine/metric-source.js) -- the new reactive "this lazy-fill
//      source finished its one fetch attempt" notification the composition's `peaksSvcSettled`
//      signal is built on. Reverting the `_notifyLazySettled` calls inside `_triggerLazyFill`
//      (metric-source.js) would make test group 2's "fires once the loader resolves/rejects"
//      cases hang forever (the callback never fires) -- caught by this file's own fake-timer
//      assertions, not by a passing-either-way shape.
//
// `computeCuratedHomeReady`'s CONSUMER (CuratedHomePanel's `dataReady`/`bodyReady` gate) is
// already covered end-to-end by dispatch-curated-home-cloud-race-2026-12-05.test.js and is
// unchanged by this fix -- this file does not duplicate that coverage, only the new logic this
// follow-up actually added upstream of it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeCuratedHomeReady } from '../app/App.js';
import { configureLazyFill, ensureLazyFill, onLazyFillSettled, isLazyFillPending } from '../engine/metric-source.js';

describe('computeCuratedHomeReady (App.js) -- the real AND-composition behind curatedHomeReady', () => {
  const ALL_READY = { cloudStreamsReady: true, laborMergeSettled: true, t3Settled: true, peaksSvcSettled: true };

  it('true only once EVERY one of the four signals is true', () => {
    expect(computeCuratedHomeReady(ALL_READY)).toBe(true);
  });

  it('false while cloudStreamsReady (T1+T2) alone is still pending -- the ORIGINAL v5.918 signal', () => {
    expect(computeCuratedHomeReady({ ...ALL_READY, cloudStreamsReady: false })).toBe(false);
  });

  it('false while laborMergeSettled (the standalone loadLaborRows() Supabase merge) is still pending -- ' +
     'this is exactly the gap the v5.918 fix\'s own "What\'s still open" section named and left unfixed', () => {
    expect(computeCuratedHomeReady({ ...ALL_READY, laborMergeSettled: false })).toBe(false);
  });

  it('false while t3Settled (fobRows/opsRows/ctrlRows) is still pending -- the other v5.918 "What\'s ' +
     'still open" gap: T3 starts only AFTER T2, i.e. after cloudStreamsReady already flipped true', () => {
    expect(computeCuratedHomeReady({ ...ALL_READY, t3Settled: false })).toBe(false);
  });

  it('false while peaksSvcSettled (the peaksSvcRows LAZY_FILL_SOURCES entry) is still pending -- the ' +
     'THIRD gap this follow-up found, not named in v5.918\'s own writeup, on a separate consumer-' +
     'triggered timer from T1/T2/T3 entirely', () => {
    expect(computeCuratedHomeReady({ ...ALL_READY, peaksSvcSettled: false })).toBe(false);
  });

  it('REVERT CHECK: reverting the composition back to cloudStreamsReady alone (v5.918\'s own shape) ' +
     'would wrongly report ready while the other three gaps are still open -- proving this test ' +
     'actually exercises the widened composition, not just a trivially-true helper', () => {
    const preFixShape = ({ cloudStreamsReady }) => cloudStreamsReady; // the OLD (reverted) composition
    const stillRacing = { cloudStreamsReady: true, laborMergeSettled: false, t3Settled: false, peaksSvcSettled: false };
    expect(preFixShape(stillRacing)).toBe(true);        // what the old code would have said: wrong
    expect(computeCuratedHomeReady(stillRacing)).toBe(false); // what the real fix says: correct
  });

  it('missing/undefined fields are treated as not-ready (fail-closed), never crash', () => {
    expect(computeCuratedHomeReady({})).toBe(false);
    expect(computeCuratedHomeReady({ cloudStreamsReady: true })).toBe(false);
  });
});

describe('onLazyFillSettled (metric-source.js) -- reactive "this lazy source finished its one fetch ' +
  'attempt" notification backing peaksSvcSettled', () => {
  // `_lazyState`/`_lazySettleCbs` are module-level in metric-source.js and persist for this whole
  // file's lifetime (no reset hook exported) -- each test below uses its OWN real
  // LAZY_FILL_SOURCES entry so one test's settled state can never leak into another's "still
  // pending" assertion.

  it('fires once the loader resolves -- the success path _triggerLazyFill\'s .then() now calls ' +
     '_notifyLazySettled from', async () => {
    const SRC = 'peaksSvcRows';
    let resolveLoader;
    const loaderPromise = new Promise(res => { resolveLoader = res; });
    let setDsCalls = 0;
    configureLazyFill({ setDs: (fn) => { setDsCalls++; fn({}); }, loaders: { [SRC]: () => loaderPromise } });

    expect(ensureLazyFill(SRC)).toBe(true); // just triggered -> pending
    const cb = vi.fn();
    const unsub = onLazyFillSettled(SRC, cb);
    expect(cb).not.toHaveBeenCalled(); // still pending -- must NOT fire early

    resolveLoader([{ loc: '3708', date: new Date() }]);
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(1));
    expect(isLazyFillPending(SRC)).toBe(false);
    expect(setDsCalls).toBeGreaterThan(0);
    unsub();
  });

  it('fires once the loader REJECTS too -- "settled" means finished either way, not "succeeded"; ' +
     'without this, a failed fetch would leave peaksSvcSettled permanently false and wedge ' +
     'curatedHomeReady forever', async () => {
    const SRC = 'peaksSalesRows';
    let rejectLoader;
    const loaderPromise = new Promise((_, rej) => { rejectLoader = rej; });
    configureLazyFill({ setDs: () => {}, loaders: { [SRC]: () => loaderPromise } });

    ensureLazyFill(SRC);
    const cb = vi.fn();
    onLazyFillSettled(SRC, cb);
    expect(cb).not.toHaveBeenCalled();

    rejectLoader(new Error('network down'));
    await vi.waitFor(() => expect(cb).toHaveBeenCalledTimes(1));
    expect(isLazyFillPending(SRC)).toBe(false);
  });

  it('fires IMMEDIATELY (synchronously) if the source already settled before this was called -- a ' +
     'caller that subscribes late (e.g. a second mount) never hangs on a fetch that already finished', async () => {
    const SRC = 'auditRows';
    configureLazyFill({ setDs: () => {}, loaders: { [SRC]: () => Promise.resolve([]) } });
    ensureLazyFill(SRC);
    await vi.waitFor(() => expect(isLazyFillPending(SRC)).toBe(false));

    const cb = vi.fn();
    onLazyFillSettled(SRC, cb);
    expect(cb).toHaveBeenCalledTimes(1); // synchronous -- no fetch left to wait on
  });

  it('fires immediately for a source that was never triggered at all (e.g. no Supabase client ' +
     'configured, so the loader is never called) -- matches the non-wedging fallback every other ' +
     'startup-readiness flag in App.js already uses for that case', () => {
    const cb = vi.fn();
    onLazyFillSettled('pmixRows', cb); // a real LAZY_FILL_SOURCES entry, untouched above in this file
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
