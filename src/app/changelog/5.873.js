// @ts-nocheck
export default {version:'5.873', date:'2026-12-01', changes:[
  '**The "Dec-1 OEPE/TPPH rollup bug" that had been failing every PR since the calendar crossed ' +
  'into December is fixed — and turned out to be a test-fixture bug, not a production one.** ' +
  'Three test files assumed "today" or "the 1st of the current month" always falls inside a ' +
  'report\'s default window; that breaks specifically on the 1st-5th of any month, because ' +
  '`lastClosedBusinessDay()` (the real, documented anchor every report view uses) resolves to ' +
  'the *previous* month on the 1st by design — "last CLOSED" means yesterday\'s, never today\'s ' +
  'still-open business day. `computeTargetsVsActual`, `metricSumRatio`/`metricRate`, and the ' +
  'report windows themselves were all behaving exactly as documented the whole time. Fixed by ' +
  'anchoring two fixtures to the real `lastClosedBusinessDay()` (tautologically always inside ' +
  'every window) and removing the live-clock dependency entirely from the third (a fixed ' +
  'reference date, since the function under test is a pure function of its explicit range). ' +
  'Full suite: 959/959 files, 8720/8720 tests — first fully clean run this session. See ' +
  '`memory/finding-dec1-month-boundary-test-fixtures-2026-12-01.md`.',
]};
