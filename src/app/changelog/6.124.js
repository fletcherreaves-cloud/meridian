// @ts-nocheck
export default {version:'6.124', date:'2026-12-14', changes:[
  'Completeness-guard audit (owner: "we should protect for this throughout," following the Nov '
  + '17 DAR-pause-transition partial-day fix) -- grepped every day-level/period-level SUM '
  + 'aggregation in the app for the same bug class: a (loc, day) row that is PRESENT but only '
  + 'partially captured (not simply missing) silently counts at face value toward a weekly/'
  + 'monthly/YTD total, with no signal that the window it summed was incomplete. '
  + 'memory/finding-completeness-guard-audit-2026-12-14.md has the full audit.',
  'New `metricSumCoverage(ds, locs, range, key)` in src/engine/metric-source.js -- extracts the '
  + '(loc x day) presence-coverage arithmetic at-a-glance.js\'s computeWeeklyTrend (dispatch #300) '
  + 'already used for exactly one chart, as a shared, reusable signal any SUM-type consumer of '
  + 'metricSeries can now expose instead of re-deriving (or, as found here, not deriving at all).',
  'Closed the two real, confirmed gaps a grep + measurement turned up: src/engine/'
  + 'one-pager-data.js\'s `sumSeries` (feeds the Leadership One-Pager\'s netSales/gc/opportunity-$ '
  + 'figures) and src/engine/tracking-to-plan.js\'s `districtActual` (feeds the Tracking-to-Plan '
  + 'home-screen widget\'s weekly/monthly/YTD actual $) had ZERO completeness signal before this -- '
  + 'not even the coarse presence-based one computeWeeklyTrend already has. Both now additively '
  + 'expose `coverage`/`salesCoverage` alongside their existing sum -- every currently-displayed '
  + 'number is unchanged; a caller can now see how complete the window it just summed actually '
  + 'was, where previously it could not. Whether/how each panel should actually surface a '
  + 'low-coverage flag is left as an explicit owner decision (a display judgment call, not a '
  + 'mechanical fix) -- not applied here.',
  'Ruled out (measured, not a gap): computeWeeklyTrend itself (already has the guard this audit '
  + 'generalized); labor-allocation.js/labor-standard.js (already enforces its own mandatory '
  + '24-hour_slot completeness guard, the SQL-matched `complete_days` pattern); store-cockpit.js\'s '
  + 'week-over-week decomposition (already gated on computeLaborGapSplit\'s `complete` -- '
  + 'week-has-ended -- flag). Flagged, not fixed, as the same class but lower-priority/judgment-'
  + 'call: game-plan.js\'s computeGamePlanWeek (trailing-week vs-LY "win" framing) and '
  + 'competitive-closure.js\'s growth-baseline sums (large averaging windows dilute one bad day).',
  'Separately measured and flagged for the owner (not a code-guard gap -- a residual data-'
  + 'correction gap): the earlier Nov 17 fix corrected `qsr_daily_activity_rollup` only. '
  + '`qsr_daily_activity` (the HOURLY table, a separate pipeline feeding Labor Allocation, Daypart '
  + 'Peaks, OEPE-by-Daypart, Store Cockpit\'s intraday heat map) still carries the original '
  + 'partial-pull values for Nov 17, 2026 at every store (confirmed live: store 0003708\'s hourly '
  + 'rows still sum to $3,153.95 for that date, vs. the corrected rollup\'s $10,788.82) -- an '
  + 'open item for the owner, not touched here.',
  '12 new tests (completeness-guard-audit-2026-12-14.test.js): metricSumCoverage\'s full/partial/'
  + 'multi-loc/empty-dataset coverage math, and a revert-detecting assertion on each of the two '
  + 'fixed call sites that the coverage signal is present AND numerically distinguishes a complete '
  + 'window from a gappy one (not just that the function runs).',
  'npm run build clean; full suite passing: 1163 test files / 11172 tests, all green.',
]}
