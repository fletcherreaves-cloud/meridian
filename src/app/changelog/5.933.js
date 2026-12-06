// @ts-nocheck
export default {version:'5.933', date:'2026-12-06', changes:[
  'Drill-through audit: 9 ReportShell-based reports (Channel Mix, Labor Opportunity Cost, Cash ' +
  'Variance Pattern, Controls ↔ Food Cost Linkage, Weather Impact, Price Change Impact, Loss ' +
  'Prevention Summary, DT OEPE w/o Parked, OEPE w/o Parked by Daypart) rendered flat one-row-' +
  'per-store/period tables with no click-through to the underlying detail, even though 3 sibling ' +
  'reports in this same codebase had already solved exactly this problem. Verified first: of the ' +
  '3 cited reference implementations (fob-reference-table.js, oil-efficiency.js, conversion-' +
  'efficiency.js) only conversion-efficiency.js actually has the Items/setDrillLoc expand-in-' +
  'place pattern -- the other two have no drill-down at all. Extended conversion-efficiency.js\'s ' +
  'real pattern (not a new invention) to all 9: a "Days" button toggles an expand-in-place daily/ ' +
  'underlying-rows table below the summary, keyed by drillLoc (or a compound drillKey for the two ' +
  'reports keyed by more than loc alone -- Cash Variance Pattern\'s loc+day-of-week, Controls ↔ ' +
  'Food Cost Linkage\'s loc+month).',
  'New shared primitive: signal-registry.js\'s dailyRowsForMetrics(ds, loc, range, metricKeys) -- ' +
  'merges several metricRowsForRange() series by date into one row per day, reused (not re-' +
  'derived) by Channel Mix, Labor Opportunity Cost, and Loss Prevention\'s own new engine drill ' +
  'functions. Controls ↔ Food Cost Linkage, Cash Variance Pattern, Weather Impact and Price ' +
  'Change Impact each needed their own shaped drill (a filtered-to-one-month window, a filtered- ' +
  'to-one-day-of-week filter, a rainy/dry/hot/cool classification per day, a before/after-window ' +
  'split) and got a purpose-built engine function instead of forcing the shared one to fit. DT ' +
  'OEPE w/o Parked and OEPE w/o Parked by Daypart drill into a daily OEPE trend for the Last 30 ' +
  'Days window (metric-source.js\'s metricSeries for the whole-day report; a re-aggregation of the ' +
  'already-fetched raw hourly rows, cached per daypart, for the by-daypart report -- no second ' +
  'fetch).',
  'Date-Range Comprehensive Report ("report" panel): added the same Days drill (the real per-day ' +
  'sales/forecast/guests/TPPH/labor%/avg-check rows already computed inside buildReport, not a ' +
  'second computation) plus a "Store Dashboard →" deep link using the existing goRoute(null)+' +
  'goStore convention LeaderboardPanel/AttentionPanel already use (wired via a new onOpenStore ' +
  'prop from App.js) -- both options the audit asked for, since each is cheap once the per-store ' +
  'daily rows already exist.',
  'Monthly Projections ("monthly-proj"): added the shared LocationSelector (components/' +
  'PanelControls.js, progressive mode -- the preferred variant per the backlog) as a second ' +
  'header row, narrowing the flat grid AND the Operator/Supervisor grouped views below it (both ' +
  'already filter their own group membership against the same `locs` list, so one filter ' +
  'upstream narrows every view) to one state/patch/store.',
  '10 new tests across the 9 existing panel test files plus a new dispatch-reports-drillthrough-' +
  '2026-12-06.test.js (Date-Range Report\'s Days + Store Dashboard deep link, Monthly ' +
  'Projections\' location pills) -- each renders the REAL panel end-to-end (Run Report -> click ' +
  'Days -> read the real underlying rows), not an isolated call to an extracted drill function.',
  'Build clean; full suite passing. No DDL, no new Supabase tables -- every drill reads data the ' +
  'report\'s own existing engine call already had in scope.',
]};
