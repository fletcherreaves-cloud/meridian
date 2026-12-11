// @ts-nocheck
export default {version:'6.065', date:'2026-12-11', changes:[
  'Fixed a real data-loss bug in the LifeLenz DAR pull (the stream now standing in for the '
  + 'paused QSRSoft DAR pull): the hourly `5 * * * *` cron does not actually fire hourly in '
  + 'practice -- measured live over two weeks of run history, GitHub\'s scheduler fires it every '
  + '6-12+ hours despite the hourly schedule. The pull\'s self-heal only re-covered a fixed '
  + '6-hour trailing window on every run, so any gap wider than 6h (routine, given the real '
  + 'cadence) left a permanent hole that was never backfilled -- the exact cause of a live "no '
  + 'data for today" Live Ops banner, re-measured the same day. `scripts/lifelenz-dar-pull.mjs`\'s '
  + 'new `computeWindow()` now widens the pull window back to the last row the table actually '
  + 'has (capped at a 7-day ceiling, `LIFELENZ_DAR_MAX_LOOKBACK_HOURS`) whenever the real gap '
  + 'exceeds the 6h floor, so every run fully backfills since its own last success regardless of '
  + 'how erratically the trigger fires. 7 new tests.',
]};
