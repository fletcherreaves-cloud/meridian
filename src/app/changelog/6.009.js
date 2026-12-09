// @ts-nocheck
export default {version:'6.009', date:'2026-12-09', changes:[
  'Fixed a real startup-speed bug, root-caused from a live trace of the owner\'s own "Very slow ' +
  'load" health-dot report: loadQsrActSummary was treating a normal EMPTY delta sync (nothing ' +
  'refreshed in qsr_daily_activity_rollup since the last watermark -- the common case on every ' +
  'load after the first) as "rollup table unavailable," triggering the expensive ~40-request ' +
  'hourly-pagination fallback every time. Now an empty delta returns cleanly with no fallback; a ' +
  'genuinely empty non-delta window still falls back as before. Measured in the trace at several ' +
  'extra seconds of serial requests on an otherwise-healthy load.',
]}
