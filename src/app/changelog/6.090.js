// @ts-nocheck
export default {version:'6.090', date:'2026-12-13', changes:[
  'Fixed: At-A-Glance\'s "Action Required" checklist banner could freeze on a stale "LifeLenz '
  + 'labor/schedule is Nd old" verdict even right after a real, successful sync (owner report, '
  + 'same morning confirmed via the GitHub Actions API that the real pull had succeeded). Root '
  + 'cause: `worstAuto`\'s `useMemo` depended on `ds?.[s.dsField]?.length`, not the array itself -- '
  + 'but `mergeLifelenzScheduleDelta()` (and 11 sibling `merge*Delta()` functions) REPLACE a row '
  + 'in place at its existing key within a sliding window, so a healthy daily sync typically '
  + 'leaves the array\'s LENGTH unchanged (one row ages out the back for one added at the front) '
  + '-- the length-based dependency never changed, so the memo never re-ran. Switched to the '
  + 'array reference itself, which `setDs` always replaces on a real update. Same fix applied to '
  + 'the "Data: X (Nd ago)" headline\'s `latestLab`/`dataAge` memo. 1 new test '
  + '(src/__tests__/at-a-glance-checklist-freshness.test.js), confirmed to fail against the '
  + 'pre-fix `.length`-based dependency and pass against the fix. Full writeup: '
  + 'memory/finding-ataglance-worstauto-length-dep-2026-12-13.md.',
  'Fixed: the Intelligence Summary tile\'s "🎯 Priority Brief →" button did nothing (owner '
  + 'report). Root cause: `App.js` has two separate, independently-maintained `onOpenModal` '
  + 'handlers -- a shell-level one with a \'priority-brief\' case, and a narrower one passed '
  + 'specifically into `AtAGlance` that never had a matching case for it. Added the missing case '
  + 'with the same `analytics.district` permission gate the shell handler already uses.',
  'Fixed: the Controls & Integrity tile could show "T-Red After %: —" right next to a real '
  + '"T-Red After Count: 0" for the same metric, same period (owner report, screenshot). Root '
  + 'cause: `loadOpsCashSheet`\'s dollar-amount fields (`treds_after_amt`/`treds_before_amt`) and '
  + 'count fields (`treds_after_qty`/`treds_before_qty`) are two independent raw DB columns that '
  + 'can be populated inconsistently by whatever upstream report last wrote the row -- a '
  + 'confirmed zero count doesn\'t guarantee the $ column is also 0 rather than null. Since zero '
  + 'incidents can never produce a nonzero dollar total, a confirmed `qty===0` now implies a zero '
  + '$ amount for the percentage calc, closing the gap one layer upstream of where the earlier '
  + '(2026-08-04) `avgOf` zero-filtering fix already helps once a real 0 exists. Extracted the '
  + 'row-mapping logic into a new exported `mapOpsCashSheetRow` so it\'s directly unit-testable; '
  + '5 new tests (src/__tests__/dispatch-tred-pct-null-vs-zero-2026-12-13.test.js).',
  'At-A-Glance\'s "Needs You Today" and "Manual Pull Needed" tiles were visibly taller than every '
  + 'sibling front-door tile because each capped its list with an unbounded "+N more" link instead '
  + 'of a fixed, scrollable body (owner report). Both now scroll internally at a 260px cap -- '
  + 'matching the one existing scrollable-list precedent in this file -- with every item reachable '
  + 'by scrolling, not just the first 5-6.',
]}
