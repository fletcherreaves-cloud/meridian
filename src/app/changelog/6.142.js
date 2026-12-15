// @ts-nocheck
export default {version:'6.142', date:'2026-12-15', changes:[
  'Patch Heatmap "27 critical / 1 watch / 0 clean" audit (owner screenshot, 2026-12-15). '
  + 'Measured against live production before touching anything (standing "measure it, don\'t '
  + 'reason about it" rule): the suspected calibration regression (#219\'s badAt constants) is '
  + 'UNCHANGED since 2026-08-11 -- Sales/FOB/Labor/Speed still 27/1.9/8.8/73, confirmed via file '
  + 'history, so that half of the hypothesis is ruled out. No real district-wide sales collapse '
  + 'either -- real matched-day sales data for the window, once correctly sourced (see below), '
  + 'spans a normal -12%/+17% store-to-store spread, not a uniform decline.',
  'CONFIRMED real, separate defect: `pipeline.js`\'s `buildStore()` computed `store.pSales`/'
  + '`store.pLY` -- the Patch Heatmap\'s ONLY input for its "Sales" dimension -- by reading '
  + '`ds.laborRows`/`ds.laborByLoc` (the manual-upload-only Labor Report table) directly, with '
  + 'no call into the shared auto-first resolvers (`metric-source.js`/`vs-ly.js`) every other '
  + 'vs-LY consumer already uses -- a standing-rule violation. `buildBrief`\'s own SALES DECLINE '
  + 'finding, a few lines above this same function, had already worked around exactly this by '
  + 'building its own correctly-sourced comparison via `matchedVsLY` rather than trusting the '
  + 'pSales/pLY passed into it -- without ever fixing the source those two params came from.',
  'Measured live (service-role read against production `labor_rows`): the table has had no '
  + 'organic upload since 2026-11-30, and the only rows inside a typical current 28-day window '
  + 'are a 2026-12-06/2026-12-10 bulk backfill covering just 2 of the 28 days per store '
  + '(Nov 19 + Nov 21) -- confirmed by `uploaded_at`, both December timestamps against November '
  + 'report_dates, i.e. a backfill artifact, not daily manual uploads. Recomputing the OLD '
  + 'algorithm against that real data for every real store with any matched day gave Sales pct '
  + 'ranging -11.6% to +16.6% (bandFromGap/badAt=27 -> clean/watch only, never critical) -- so '
  + 'this defect, while real, does NOT by itself explain a uniform "27 critical" reading on its '
  + 'own; it DOES mean the dimension was running off ~2 stale days instead of a real trailing 28.',
  'Fixed anyway, since it is a genuine standing-rule violation independent of whether it fully '
  + 'explains the screenshot: `pSales`/`pLY` now route through the same `matchedVsLY()` call '
  + '(`engine/vs-ly.js`) `buildBrief`\'s own sibling SALES DECLINE finding already uses, with an '
  + 'identical cut4/now4 window. `matchedVsLY`\'s auto-first chain (`qsrActSummaryRows` -- which '
  + 'already carries the `dar_rows` live manual-DAR fallback via the 2026-12-14 '
  + '`withDarAutoFallback` fix -- then `laborRows`, then `salesLedgerRows`) gives every real '
  + 'store close to full 28-day coverage instead of 2 stale days, while preserving the exact '
  + 'matched-day-only semantics (a day counts on both sides only when both have real data) the '
  + 'removed code implemented by hand. No change to bandFromGap/badAt, storeDimensions, or '
  + 'patchDimensions -- this is a data-SOURCE fix only.',
  'The "No data available" / flip-flopping-between-reloads symptoms reported separately the '
  + 'same day (post v6.140 merge) were investigated and are NOT explained by this fix or by '
  + 'this file: they require essentially every dimension input to resolve to nothing on every '
  + 'patch, which this defect\'s real-world magnitude cannot produce (see above), and the '
  + 'pattern (data present then absent, wrong date windows, numbers changing on reload) matches '
  + 'a loading-timing defect class, not a data-sourcing one -- flagged separately for the owner, '
  + 'not fixed here.',
  '4 new tests (`dispatch-patch-heatmap-sales-autofirst-2026-12-15.test.js`), including a '
  + 'revert check: 2 of the 4 fail against the pre-fix code, 2 (matched-day-only semantics, the '
  + 'seeded-demo fallback) pass either way, confirming the test actually exercises the fix and '
  + 'not just the engine in isolation. Full measurement detail: '
  + '`memory/finding-patch-heatmap-sales-stale-laborrows-2026-12-15.md`.',
]};
