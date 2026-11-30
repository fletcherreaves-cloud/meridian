// @ts-nocheck
export default {version:'5.863', date:'2026-11-30', changes:[
  '**Fix: "🔖 Commit this week" falsely reported "Committed 0 store(s)... 28 skipped (no ' +
  'forecast captured yet)"** despite 440+ real weekly captures already existing for the real ' +
  'current week. `projections.js`\'s `commitWeekForAllStores` reused the grid\'s own `weekStart` ' +
  'state — anchored to `settings.weekStartDay` (default Wednesday) for display — as the capture ' +
  'lookup\'s target date. But `forecast_rolling_captures`/`forecast_commits` are deliberately ' +
  'keyed by the real ISO Monday, independent of `weekStartDay` (the 2026-11-09 Commit & Drift ' +
  'design\'s own explicit words). On a Monday, that formula resolves `weekStart` to the ' +
  'FOLLOWING Monday — a date with zero real rows — while 440+ real rows sat under the correct ' +
  'key the whole time. Added `mondayOf(d)` to `forecast-drift.js` (same definition as ' +
  '`scripts/forecast-rolling-capture.mjs`\'s own) and switched the commit action to use it ' +
  'instead of `weekStart`; the grid\'s own display is untouched. `DriftPanel`\'s prop renamed ' +
  '`weekStart`→`commitWeekMonday` to make the distinction explicit at the call site. 3 new ' +
  'tests, including a direct reproduction pinned to the real live date this was found on.',
]};
