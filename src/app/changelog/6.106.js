// @ts-nocheck
export default {version:'6.106', date:'2026-12-13', changes:[
  'Panel Readiness Batch 4: Daily Activity Feed (Live Ops) -- the "Pace vs Plan / Projected EOD '
  + '/ Full-Day Plan" cards have silently vanished since the 2026-11-17 DAR compliance pause '
  + '(DAR-pause ripple audit finding #3, memory/finding-dar-pause-ripple-audit-2026-12-12.md) '
  + 'because neither LifeLenz/manual fallback shape carries QSRSoft\'s own hourly plan figures, '
  + 'and intradayPace() correctly returns null with the whole card block simply not rendering -- '
  + 'no error, no explanation. Chose "explain, don\'t fabricate a substitute plan number" (a '
  + 'different methodology call, flagged not attempted): LiveOpsTab now shows an explicit "Pace '
  + 'vs Plan unavailable -- schedule-paused" banner in that case, and the per-store Sales Pace % '
  + 'column shows "paused" instead of a bare "--" when that store\'s hours are all '
  + 'fallback-sourced. Self-contained off the rows\' own _src tag -- no new ds/stream-freshness '
  + 'wiring needed. 3 new tests.'
]}
