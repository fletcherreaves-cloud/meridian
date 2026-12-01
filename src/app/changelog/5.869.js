// @ts-nocheck
export default {version:'5.869', date:'2026-12-01', changes:[
  '**[sweep:panel-contract] Visit Readiness can now filter to an arbitrary custom combination ' +
  'of stores, not just All/State/Patch/single-store.** First run of the weekly self-maintenance ' +
  'sweep\'s panel-contract dimension found this file\'s own backlog note (`memory/panel-contract' +
  '.md`) had named `visit-readiness.js` as a `multi:true` candidate — same `locScope` → scope-' +
  'string → `locs` shape already converted on `weekly-count-status-report.js`/`count-timing-' +
  'report.js`/`missed-count-report.js`. Converted the same way: pick any combination of stores ' +
  'in the dropdown multi-select and the readiness roster, district rollup, and printed/CSV ' +
  'report all scope to exactly that set, labeled "Custom (N stores)". Every existing All/State/' +
  'Patch/single-store selection is unchanged. The backlog note had also grouped `checklist-' +
  'fill.js` in with this candidate — re-measured and corrected: it\'s a single-store checklist-' +
  'fill action, not a cross-store report, so there is no multi-store operation to attach to and ' +
  'it was left alone. Full findings in `memory/panel-contract.md`\'s 2026-12-01 entry.',
]};
