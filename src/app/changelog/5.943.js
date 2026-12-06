// @ts-nocheck
export default {version:'5.943', date:'2026-12-06', changes:[
  'View-As-Role preview sandbox: closed the `scopedStores` wiring gap named in the master RBAC ' +
  'audit (memory/master-rbac-release-recommendation-2026-12-05.md §3.2/§4.8) for its 9 named ' +
  'panels -- district-lens, composite-indices, trend-report, yoy-trends, trends, signals, ' +
  'dar-daypart, aiscan, news. An admin clicking "preview as GM" for a single-store account was ' +
  'still being handed the real, unsimulated `stores` prop at these 9 panels\' App.js render ' +
  'sites, so the sandbox showed the full company-wide store list instead of the one store a ' +
  'real restricted login would see. Not a live data leak (Supabase RLS on `accessible_locs` ' +
  'already narrows a REAL restricted login\'s actual rows regardless of this prop) -- this made ' +
  'the sandbox untrustworthy for sanity-checking the separate, owner-level per-role preset work.',
  'Fix shape, per panel: App.js now passes `stores:scopedStores` (the same shared, role-narrowed ' +
  'list `district-lens`\'s own 2026-11-11 fix already established) at all 9 render sites. For 5 ' +
  'of the 9 -- district-lens, dar-daypart, aiscan, news, signals -- that one-line render-site ' +
  'swap was the entire fix: each already derived its own loc universe correctly from a `stores` ' +
  'prop (confirmed by reading the code, not assumed from the audit\'s own claim). The other 4 -- ' +
  'composite-indices, trend-report, trends, yoy-trends -- did not even ACCEPT a `stores` prop; ' +
  'each built its picker off a module-level `Object.keys(STORE_NAMES)`/`ALL_STORES` constant. ' +
  'These four gained the prop (falling back to the full company list only when the prop is ' +
  'omitted entirely -- `stores === undefined` -- never when a real, deliberately narrow or ' +
  'empty array is passed, so existing direct callers/tests that predate the prop keep working ' +
  'unchanged) and re-derive ALL_LOCS/ALL_STORES from it via useMemo, same shape as ' +
  'district-lens.js.',
  'composite-indices.js additionally had its `locsForSelection` default (\'all\' selection) fall ' +
  'through to the engine\'s own unscoped DEFAULT_TARGETS-wide default when no explicit loc list ' +
  'was passed -- fixed by folding the prop-derived ALL_LOCS in as the \'all\' default too, so the ' +
  'default view is scoped, not just the picker\'s other options.',
  'signals.js: fixed the one SignalsPanel-wide `availLocs` (feeds the Built-in tab\'s store filter ' +
  'and the Projection Accuracy tab) the same way. Flagged, not fixed, as a separate and deeper ' +
  'gap: ScannerTab/CorrelationsTab/SignalBuilder/CsatDriversTab/StoreControlsTab each still ' +
  'compute their OWN independent availLocs/LOCS straight off STORE_NAMES and are not wired to ' +
  'any `stores` prop -- those tabs do not accept one today, so this is a bigger lift than the ' +
  'render-site wiring fix this dispatch was scoped to.',
  'news.js: NewsPanel\'s LocationSelector (mode:\'progressive\') now offers only the scoped ' +
  'State/Patch/Store tiers. Deliberately NOT touched: its default \'All Locations\' scope ' +
  'intentionally shows every story regardless of the `stores` prop (existing, tested behavior -- ' +
  'see news-panel-location-selector.test.js\'s own "shows both stories with All Locations ' +
  'selected" case) -- that is a separate product decision about local-news visibility, not part ' +
  'of this gap.',
  'One parameterized test, src/__tests__/dispatch-viewas-scope-9-panels-2026-12-06.test.js (25 ' +
  'tests): a describe.each over 6 of the 9 panels (dar-daypart, composite-indices, trends, ' +
  'trend-report, yoy-trends, signals) renders each real component with a single-store `stores` ' +
  'array and asserts the other real company store never appears in its location picker, then ' +
  'reruns unscoped and asserts it does -- same shape as the 2026-11-11 precedent\'s own tests. ' +
  'news gets its own small render test (progressive-picker drill-down, since its default view is ' +
  'deliberately unscoped). district-lens/aiscan are covered by a direct render-site grep (both ' +
  'already had correct internal scoping pre-dispatch) plus a combined grep asserting all 9 ' +
  'render sites use `scopedStores`.',
  'Full suite passing, build clean (eager payload unchanged from the entry\'s own prior reading ' +
  '-- this change touches lazy-loaded panel chunks only, not App.js\'s static import surface).',
]};
