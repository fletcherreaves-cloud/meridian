// @ts-nocheck
export default {version:'5.920', date:'2026-12-05', changes:[
  'Curated Home residual-race follow-up: v5.918 gated the panel\'s flag-dependent body on ' +
  '`cloudStreamsReady` (App.js\'s T1+T2 signal) and measured 7/8 fresh-load probe runs ' +
  'converging, but its own writeup named two more races left open -- the standalone ' +
  'loadLaborRows() Supabase merge, and T3 (fobRows/opsRows/ctrlRows), both landing AFTER ' +
  'cloudStreamsReady already flips true. This pass closes both, plus a THIRD found while ' +
  'investigating: ds.peaksSvcRows is a metric-source.js LAZY_FILL_SOURCES entry that loads on ' +
  'a completely separate, consumer-triggered timer, independent of T1/T2/T3 entirely.',
  'New `computeCuratedHomeReady` (App.js) ANDs in all four signals -- cloudStreamsReady, a new ' +
  'laborMergeSettled, a new t3Settled, and a new peaksSvcSettled (backed by metric-source.js\'s ' +
  'new onLazyFillSettled, which also now eagerly triggers the peaksSvcRows fetch at startup ' +
  'instead of waiting for whichever panel opens first) -- threaded into CuratedHomePanel\'s ' +
  '`dataReady` prop in place of `cloudStreamsReady` alone. `cloudStreamsReady` itself is ' +
  'untouched -- PerformanceReviewsPanel keeps its original T2-only timing.',
  'Live 8-run Playwright probe (fresh browser context each run, same shape as v5.918\'s own) ' +
  're-reproduced the residual race on current code (7/8 identical, 1/8 an incomplete render), ' +
  'then measured full convergence post-fix (10/10 identical across a 10-run re-check).',
  'New regression test (dispatch-curated-home-residual-race-2026-12-05.test.js, 11 tests) ' +
  'covers computeCuratedHomeReady\'s AND-composition and onLazyFillSettled\'s settle/reject/' +
  'already-settled/never-triggered cases -- confirmed non-vacuous by a deliberate temporary ' +
  'revert of each. Full suite, build, and the visual-regression suite (including Curated ' +
  'Home\'s own clipped header baseline, unchanged) all clean.',
]};
