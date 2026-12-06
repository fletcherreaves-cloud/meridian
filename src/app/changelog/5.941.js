// @ts-nocheck
export default {version:'5.941', date:'2026-12-06', changes:[
  'Drill-down audit follow-up ("I should be able to open a panel and easily find what I am ' +
  'looking for through search or selection from button pills") -- 6 panels that had button ' +
  'pills or a flat list but no text search, or a selector gap next to one that already had it. ' +
  'Reports Hub (my-reports): added a free-text search box above the category tab strip -- ' +
  'narrows whichever tab/category is currently open by report name/description as you type, ' +
  'with a match count and Clear, rather than replacing the tab pills.',
  'Custom Report Builder (custom-reports): the dozens-of-toggle-buttons metric picker gets a ' +
  'free-text filter -- narrows which metric buttons render per category as you type; an already-' +
  'selected metric stays selected even once it scrolls out of the filtered view.',
  'Item Velocity (item-velocity): minor, as scoped -- a small name-search box appears once a ' +
  'report has been run, filtering the top-N item list (and its CSV export) by item name.',
  'Pay Rate History (src/views/pay-rate-history.js): this report had neither a LocationSelector ' +
  'nor the store/district rollup actually filtering anything -- its row click only toggled the ' +
  'section open/closed. Added the shared LocationSelector (PanelControls.js, mode:full/' +
  'variant:dropdown) driving a real store/state scope over the detail table and its totals, AND ' +
  'wired that SAME selection to the rollup: clicking a store row or the OK/FL district total row ' +
  'now filters the detail table to it (click again, or the selector\'s own Clear, to reset). ' +
  'Judgment call: one shared selection state drives both controls rather than two independent ' +
  'filters, since a report can only sensibly be scoped to one location at a time.',
  'Labor Allocation (labor-allocation.js), By Store tab: extended the sibling Labor Analytics ' +
  'tab\'s existing LocationSelector pattern (same hub, same mode:full/variant:dropdown shape) to ' +
  'this tab\'s per-store table instead of building a new control -- picking a store/state/patch ' +
  'narrows PerStoreTable to it; District/Overnight/VLH Guide tabs are unchanged.',
  'Access Log (access-log.js): added a free-text filter across the visible columns (who, event, ' +
  'panel, when) over the loaded 500 events, with a "N of 500" count while filtering.',
  'All six reuse real theme tokens (var(--surf)/var(--bdr)/var(--text)/var(--r)/var(--adim)), no ' +
  'new hand-rolled input styling, and none hand-rolls a 6th LocationSelector variant -- Pay Rate ' +
  'History and Labor Allocation both reuse the existing PanelControls.js component verbatim. ' +
  'Build clean, full suite green, no schema/DDL. Three parallel dispatches covered analytics.js + ' +
  '9 ReportShell reports, delivery-mix.js/promo-roi.js, and forecast-exceptions.js/lifelenz.js/' +
  'pace-to-target.js/store-dash.js/yearly-projections.js in the same audit -- this dispatch only ' +
  'touched the 6 panels listed above, no overlap.',
]};
