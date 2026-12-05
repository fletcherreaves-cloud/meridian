// @ts-nocheck
export default {version:'5.918', date:'2026-12-05', changes:[
  'Fixed the real Curated Home non-determinism Sable\'s visual-regression probe found (same-day ' +
  'companion finding, memory/finding-visual-regression-2026-12-05.md): reloading the identical ' +
  '?panel=curated-home URL in fresh browser contexts produced different flag counts and ' +
  'different footer row counts each time -- not a flaky test, a real race between how much of ' +
  'this account\'s cloud data had landed and when the panel\'s own district-wide flag scan ' +
  '(computeMorningBrief -> buildCuratedHomeItems) ran. Reused the exact existing fix for this ' +
  'same class of race -- App.js\'s cloudStreamsReady signal, already threaded into Performance ' +
  'Reviews\' KPITab as its own dataReady prop for its identical auto-fill-button race -- now also ' +
  'threaded into CuratedHomePanel. The panel\'s stable header chrome (icon, title, subtitle, ' +
  'Share button, Huddle banner, format picker) renders unchanged either way; only the flag- ' +
  'dependent BODY (Game Plan / The Patch / The Bridge / The Ledger / Checklist-Bullets-Narrative) ' +
  'now waits for dataReady before showing real numbers, with an honest loading message in the ' +
  'meantime.',
  'Measured, not assumed: an 8-run fresh-context Playwright probe before the fix reproduced the ' +
  'same-shape non-determinism the original finding described (runs landed on a real flag, an ' +
  'all-clear, and one incomplete/empty render, all from the identical URL); the same probe after ' +
  'the fix converged to the same result on 7 of 8 runs. One residual race remains and is NOT ' +
  'claimed fixed here -- ds.laborRows\'s own Supabase merge (a separate fire-and-forget effect in ' +
  'App.js, never part of the awaited T1/T2/T3 chain cloudStreamsReady gates on) can still land ' +
  'after dataReady flips true. Full writeup, numbers, and the follow-up this surfaced: ' +
  'memory/finding-curated-home-race-fix-2026-12-05.md.',
  'New regression test (dispatch-curated-home-cloud-race-2026-12-05.test.js) mounts the real ' +
  'CuratedHomePanel with dataReady:false/true/omitted -- confirmed it fails against the pre-fix ' +
  'code (the loading message never appears, the real content always renders) and passes against ' +
  'the fix, per the standing "would this verification still pass if the change were reverted?" ' +
  'rule. Full suite (992 files / 9044 tests) and the visual-regression suite (7/7, including ' +
  'Curated Home\'s own clipped baseline, unchanged) both pass.',
]};
