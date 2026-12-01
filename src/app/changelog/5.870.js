// @ts-nocheck
export default {version:'5.870', date:'2026-12-01', changes:[
  '**[sweep:duplication] Two hand-rolled week-boundary computations replaced with the shared ' +
  '`weekStartOf()` helper — the exact bug class it was built to eliminate.** Weekly ' +
  'self-maintenance sweep\'s first run of the `duplication` dimension: `weekStartOf()`\'s own ' +
  'doc comment says it outright ("If you find yourself computing a week boundary by hand, that ' +
  'is the bug"), and changelog 5.059 already found "23 distinct week-boundary computations ' +
  'across 13 files, of which 12 hardcoded a day" the last time this was swept. Two more had ' +
  'crept back in: ' +
  '**Record Day**\'s weekly-record rollup was hand-anchoring to Sunday (`dt.getDate() - ' +
  'dt.getDay()`), a REAL, live divergence — the app\'s business week defaults to Wednesday ' +
  '(`settings.weekStartDay`, "McDonald\'s standard") and every other weekly view (Schedule ' +
  'Summary, Smart Targets, Projections, Analytics) already groups Wed-Tue. Record Day\'s "Best ' +
  'Week" sales/GC figures were silently being summed over a different 7-day window than every ' +
  'other weekly report, and could pick a different specific week as "the record." ' +
  '**Scheduling**\'s own `weekWednesday()` hardcoded day 3 instead of reading the live setting ' +
  '— currently invisible (same result while the default stays Wednesday) but would silently ' +
  'stop matching the rest of the app the moment that default is ever changed. Both now ' +
  'delegate straight to `weekStartOf()`. Full findings: `memory/plan-duplication-sweep-' +
  '2026-12-01.md`.',
]};
