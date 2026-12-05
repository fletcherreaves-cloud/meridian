// @ts-nocheck
export default {version:'5.909', date:'2026-12-05', changes:[
  'Location-picker + dropdown-cleanup UI consistency sweep -- two backlog items, same flavor ' +
  '(panel-contract/UI-consistency QA).',
  'Item 1 (memory/project-backlog.md §A, location-selector mode sweep): re-measured rather ' +
  'than trusted the 2026-11-01 backlog table -- it was stale. Every one of the 5 named ' +
  '\'full\'-mode panels (eom-dashboard.js, visit-readiness.js, weekly-count-status-report.js, ' +
  'count-timing-report.js, missed-count-report.js) had already been converted to ' +
  'mode:\'progressive\' or mode:\'full\'+variant:\'dropdown\'+multi:true by other dispatches ' +
  'since then, including eom-dashboard.js\'s own flagged self-inconsistency. The one remaining ' +
  'flat-pill-dump LocationSelector call (above-store-onepager.js) is deliberate -- guarded by ' +
  'dispatch-160-panel-contract.test.js -- and was left alone. Zero code changes for this item; ' +
  '§A marked RESOLVED. Full re-measurement: memory/finding-location-selector-sweep-2026-12-05.md.',
  'Item 2 (Notes 73 #2 / finding-ui-consistency-audit-2026-11-07.md): promoted ' +
  'PanelControls.js\'s private `_selectStyle` to an exported `simpleSelectStyle` (same literal ' +
  'values, no behavior change) and converted 8 of the 113 named hand-rolled <select> call sites ' +
  'across 6 files -- event-impact.js\'s own named self-disagreement (two selects 29 lines ' +
  'apart), the customer-complaints.js/graded-visits.js and count-timing-report.js/' +
  'fob-reference-table.js style clusters, and one free exact-match dedup ' +
  '(delivery-reconciliation-panel.js). event-impact.js\'s dense per-row table-cell select was ' +
  'deliberately left smaller (a real context difference, not drift). Remaining 105 call sites ' +
  'across 31 files are an explicit, named remainder for future opportunistic conversion.',
]};
