// @ts-nocheck
export default {version:'6.130', date:'2026-12-15', changes:[
  'Fixed "Tracking to Plan" (At A Glance home-screen tile) reading a false, misleadingly-low '
  + 'pace -- owner report, 2026-12-15: the Sales tile\'s actual $ matched MyQSRSoft\'s real "All '
  + 'Net Sales" total EXACTLY for Dec 9-13 (5 days), but Tracking to Plan showed 76% because it '
  + 'compared that 5-day real actual against a flat 7-day week\'s plan (dailyRunRate*7) -- the '
  + 'window nominally ran Dec 9-15, but the most recent day(s) had not yet posted real sales '
  + '(QSRSoft DAR compliance pause / a LifeLenz-or-manual-fallback pull still in flight), a '
  + 'data-latency fact with nothing to do with how the store actually performed. The ACTUAL leg '
  + 'was never wrong; the PLAN leg assumed every calendar day in the window had already posted.',
  'Re-verified independently before touching anything (CLAUDE.md\'s "measure it, don\'t reason '
  + 'about it"): read `src/engine/tracking-to-plan.js`\'s `periodPace` directly and confirmed '
  + '`weekPlanToDate`/`monthPlanToDate` used a flat day-count with no connection to real data '
  + 'presence, then queried production Supabase directly (qsr_daily_activity_rollup empty for '
  + 'all of December, as CLAUDE.md\'s QSRSoft pause note says; dar_rows/lifelenz_dar both carrying '
  + 'real daily sales through the most recent closed day) to confirm the shape of the gap this '
  + 'tile is exposed to.',
  'Fix reuses, rather than reimplements, this engine\'s own existing pacing signal: '
  + '`districtActual`\'s `coverage` field (daysPresent/expectedDays, added 2026-12-14 for the '
  + '"presence vs completeness guard" audit) was computed but explicitly left "not acted on". '
  + '`weekPlanToDate`/`monthPlanToDate` now multiply by that same coverage ratio, so the plan is '
  + 'prorated to the days that have ACTUALLY posted real sales data, not just the days that '
  + 'happen to sit inside the calendar window -- a trailing 7-day window with only 5 real days '
  + 'loaded now paces against a 5-day plan, not a 7-day one. YTD\'s already-closed prior months '
  + 'are left unscaled (real, fully-elapsed history, not an in-flight latency gap); only the '
  + 'current month\'s elapsed-day share (already coverage-prorated via monthPlanToDate) feeds '
  + 'into it. With zero sales data loaded at all, plan now collapses to 0 alongside actual '
  + '(pacePct reads null/"—") instead of a misleading flat-plan 0%.',
  'Separately fixed the topbar date-range chip reading "This Week (8d)" for a real 7-day week. '
  + 'Root cause: `nDays()` (src/utils/date.js) diffed raw millisecond timestamps, but every '
  + '`DATE_PRESETS` entry (shell.js) builds its range as sodOf(start)/eodOf(end) -- eodOf\'s '
  + '+999ms residue made a genuine 7-day span\'s ms-diff land at 6.999999988... days, which '
  + '`Math.round` rounds UP to 7, then the function\'s own "+1" made it 8. `nDays` now normalizes '
  + 'both ends to start-of-day (sodOf) before diffing, removing the residue. Affects every '
  + '"(Nd)" label and "· N days" footer line the topbar DatePicker renders, for every preset and '
  + 'custom range -- not special-cased to "This Week".',
  'Tests: rewrote tracking-to-plan.test.js\'s periodPace suite for the new coverage-prorated '
  + 'plan math (including a direct regression test reproducing the reported 5-of-7-days shape, '
  + 'proving a store genuinely on-pace for its real days now reads ~100%, not the old false '
  + '~71-76%), and added an nDays describe block to date-sod-eod.test.js covering the exact '
  + 'sodOf/eodOf-built-range shape that was undercounting. completeness-guard-audit-2026-12-14\'s '
  + 'own `coverage`-only tests are unaffected (they never asserted `plan`).',
]};
