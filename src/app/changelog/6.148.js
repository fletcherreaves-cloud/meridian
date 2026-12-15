// @ts-nocheck
export default {version:'6.148', date:'2026-12-15', changes:[
  'Fixed the Performance Trends Nov/Dec numbers still being wrong after v6.146. Owner supplied his '
  + 'Operations Reports as ground truth: Nov sales +2.42% / GC -1.30%, Dec 1-14 sales +4.22% / GC '
  + '-0.23%. The app showed Nov -7.47% / GC -9.56% and Dec -12.51% / GC -15.52%.',
  'Root cause, measured live: withDarAutoFallback returned LifeLenz DAR for the WHOLE window as soon '
  + 'as it held any row, and lifelenz_dar is a PARTIAL stream on most post-pause days (e.g. 336 of '
  + '672 expected store-hour rows on 2026-12-07, $132K of a true $297K). On days it IS complete it '
  + 'matches the Operations Report to within $50; the owner\'s daily dar_rows upload matched the '
  + 'Operations Report to <0.1% on every day checked, but was never consulted. v6.146 had been '
  + 'verified only against mocked dar_rows data, never against live LifeLenz rows.',
  'Fix: LifeLenz-vs-manual is now chosen PER DATE on completeness. A LifeLenz day wins only when it '
  + 'carries (nearly) every store-hour of the window; otherwise that date comes from dar_rows; a '
  + 'partial LifeLenz day with no manual data is still returned rather than dropped. A date '
  + 'LifeLenz has no rows for at all is now filled from manual too. The manual read is bounded to '
  + 'the requested window instead of loadDarRows\' 90-day minimum.',
  'dar_rows holds two granularities (hourly in November, 15-minute in December). Quarter-hour rows '
  + 'are now collapsed to the hourly end-time slot every consumer expects (sales/GC summed, OEPE/R2P/'
  + 'CTP guest-count-weighted).',
  'Verified against live data by replaying the new rule in SQL: Dec 1-14 = $4,648,371 vs Operations '
  + 'Report $4,647,983 (0.01%); Nov 1-17 rollup + Nov 18-30 = $9,123,810 vs $9,134,326 (0.12%).',
  '13 new tests (dispatch-dar-per-date-completeness-2026-12-15.test.js); 9 fail against the pre-fix '
  + 'code, 4 are guards. dispatch-dar-3tier-fallback-2026-12-10.test.js updated: its LifeLenz-wins '
  + 'fixture is now a COMPLETE day, since a partial day now deliberately yields to manual.',
  'Performance Trends (the Combined/OK/FL Email Summary table) promoted out of Test Kitchen into Analytics '
  + '(owner answered yes on the Pass card): one-field registry flip, kind test-kitchen -> nav; its section was already analytics.',
  'NOT fixed, flagged: dar_rows for Dec 12-14 has hourly and 15-minute rows overlaid on the same '
  + '(store, date), inflating those three days ~1.75x if read alone (Dec 12: $621,889 vs true '
  + '$354,580). Today they are masked because LifeLenz is complete on those days; the writer that '
  + 'produced the overlay (Data Manager upload vs the dar-manual email handler) still needs tracing.',
]};
