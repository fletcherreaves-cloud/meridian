// @ts-nocheck
export default {version:'5.933', date:'2026-12-06', changes:[
  'Location-filter audit (panel-search-and-filter sweep): two panels -- Promo / Discount ROI ' +
  '(promo-roi.js) and 3PO Delivery / Channel Mix (delivery-mix.js, also registered as the ' +
  'retired "channel-intel" id) -- had ZERO location affordance: each rendered a single ' +
  'scrollable all-~27-stores table with no state/patch/store narrowing, failing the owner\'s ' +
  '"open a panel and easily find what I\'m looking for through search or selection from button ' +
  'pills" bar.' +
  '\n\n' +
  'Both now get the shared All -> State -> Patch -> Store `LocationSelector` ' +
  '(components/PanelControls.js, `mode:\'progressive\'` -- one tier revealed at a time, the ' +
  'established convention over a flat dropdown, matching DistrictPriorityBrief/' +
  'opportunity-dollars.js/top-bottom-performers.js). Promo/Discount ROI filters the raw per-day ' +
  'rows `buildDailyRecords` reads (glimpseRows/salesLedgerRows/laborRows/qsrActSummaryRows/' +
  'opsCashRows/ctrlRows) and the org_events promo-tag map BEFORE `computePromoDiscountRoi` runs, ' +
  'rather than filtering its already-aggregated byStore/district output -- each store\'s ' +
  'matched-day calculation is self-contained (confirmed by reading `matchedLift`, no cross-store ' +
  'dependency), so this reuses the exact same, already-measured-correct aggregation for BOTH the ' +
  'per-store table and the district verdict card, rather than re-deriving a second rollup that ' +
  'could silently disagree with it. \'All\' stays a true no-op (identical ds/userEvents ' +
  'references) so the default view can\'t regress. Also newly wired `stores` into the App.js ' +
  'call site (it was never passed before this).' +
  '\n\n' +
  '3PO Delivery / Channel Mix gets one shared Scope selector driving BOTH tabs (so switching ' +
  'tabs keeps the filter): Channel Overview filters the `stores` array before its per-store ' +
  'metric-source.js resolution runs (same self-contained-per-store reasoning); Delivery ' +
  'Platforms -- which received a `stores` prop but never read it at all -- now filters ' +
  '`aggregate(cashRows, period)`\'s output by the scoped loc set (`aggregate()` buckets ' +
  'independently per loc, so filtering its output is equivalent to pre-filtering the input ' +
  'rows). Also added the second audited gap: row click-through on both tabs\' ranking tables ' +
  'into the clicked store\'s own dashboard, via a new `onSelectStore` prop (established ' +
  'convention -- opportunity-dollars.js\'s StoreRow / top-bottom-performers.js\'s PerformerRow: ' +
  'cursor pointer on the row, onSelect(loc) on click), wired in App.js to the same ' +
  '`goStore(s);goRoute(null)` pattern every other routed ranking panel already uses.' +
  '\n\n' +
  'Promo/Discount ROI deliberately did NOT get row click-through -- the dispatch scoped that to ' +
  'delivery-mix.js only (promo-roi.js is a lever/verdict table, not a plain store ranking, and ' +
  'the audit only flagged it for a location filter).' +
  '\n\n' +
  'Verified against real multi-store fixture data in a throwaway local harness (this sandbox\'s ' +
  'Supabase returns zero rows for every tenant table, so the real dev server alone can\'t show ' +
  'narrowing): the State/Patch/Store pills visibly shrink both panels\' tables and recompute ' +
  'their district verdict/totals to match the narrowed scope, and both click-through paths fire ' +
  '`onSelectStore(loc)` with the correct loc. Harness files were never committed.' +
  '\n\n' +
  'npm run build clean, eager-payload budget unaffected (both panels are already lazy-loaded via ' +
  'lazyPanel()). Full existing suite re-run clean, no test changes needed -- both panels\' ' +
  'existing tests mount them without a `stores` prop and still pass (the new scope logic treats ' +
  'a missing/empty `stores` as "nothing to narrow," matching prior behavior exactly).',
]}
