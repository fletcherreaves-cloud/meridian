// @ts-nocheck
export default {version:'5.880', date:'2026-12-02', changes:[
  '**Fixed a real ~19h silent LifeLenz DAR pull outage going undetected** — the scheduled-pull ' +
  'watchdog and the Signals → Live Ops panel both judged freshness against a 24h cadence ' +
  '(`cadenceDays:1` + a day-scale grace), but `lifelenz-dar-pull.yml` actually runs hourly. That ' +
  'let an hourly pull sit silent for ~19 hours — about the length of an overnight gap — before ' +
  'either side would have called it stale; Live Ops instead quietly fell back to yesterday\'s ' +
  'date with no visible explanation, reading as live data at 8am. `stream-freshness.js` now ' +
  'carries hour-granularity thresholds (`cadenceHours`/`WARN_GRACE_HOURS`/`CRIT_GRACE_HOURS`) ' +
  'for `lifelenzDar`, the one genuinely-hourly stream, and `scheduled-pull-watchdog.mjs`\'s ' +
  '`checkStream`/`closeIfRecovered` pick the matching hour-based threshold (effective 4h, not ' +
  '40h) per stream. Live Ops also now shows a banner naming the date it actually fell back from ' +
  'whenever `today` has no data yet. See `memory/finding-lifelenz-dar-stale-threshold-2026-12-02.md`.',
]};
