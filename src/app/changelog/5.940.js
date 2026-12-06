// @ts-nocheck
export default {version:'5.940', date:'2026-12-06', changes:[
  'Drill-downs + consistent location filtering across 5 panels the self-maintenance audit flagged ' +
  'as dead ends against the owner\'s "I should be able to open a panel and easily find what I am ' +
  'looking for through search or selection from button pills" ask.',
  'Forecast Exceptions: each exception row now click-throughs into that store\'s own Forecast ' +
  'Table (StoreDash\'s \'forecast\' tab) -- same onOpenStore(loc,tab)->goStore pattern SwingAlarm ' +
  'and the Needs-You-Today tile already use elsewhere, wired through App.js (goRoute(null) to ' +
  'leave the route panel, then goStore). Previously a list with no way off it.',
  'LifeLenz Scheduling Gap Report: each store\'s ranking row now expands in place (same ' +
  'expand/chevron/extra-<tr> convention schedule-summary.js\'s StoreRow already uses) into a ' +
  'day-level table -- date, actual, Lifelenz projection + error%, Meridian AE forecast + error%, ' +
  'and which model was closer that day. Zero extra forecastDay calls: the per-day detail was ' +
  'already computed for the row\'s own MAPE, just captured instead of discarded. Capped to the ' +
  'most recent 30 matched days with a count note (this report can span many months post-cutover).',
  'Pace to Target, the legacy Monthly Targets grid (store-dash.js\'s MonthlyTargetManager), and ' +
  'Yearly Projections (both its Sales Pace and Target Categories views, sharing one selector so ' +
  'switching tabs keeps the same scope) were all flat district-wide tables with no way to narrow ' +
  'to one store/state/patch short of scanning every row. All three now carry the same shared ' +
  'LocationSelector (`mode:\'progressive\'`, this repo\'s standard for a hierarchy this size) ' +
  'instead of five different hand-rolled filter UIs -- one consistent interaction model, per the ' +
  'owner\'s own framing of the ask. Bulk actions that are legitimately district-wide (Monthly ' +
  'Targets\' Export/Apply-to-Forecasts/coverage count) intentionally stay unscoped by the filter; ' +
  'only the rendered rows narrow.',
  'analytics.js (the 9 ReportShell reports + monthly-proj), delivery-mix.js and promo-roi.js are ' +
  'owned by parallel dispatches and untouched here.',
]};
