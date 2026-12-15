// @ts-nocheck
export default {version:'6.146', date:'2026-12-15', changes:[
  'Fixed Performance Trends (and every other reader of loadQsrActSummary) silently losing every day '
  + 'since the 2026-11-17 QSRSoft DAR pause. Owner screenshot: the Email Summary showed Nov 2026 '
  + 'Sales -43.40% / GC -43.81% (identical ~-43% across Combined, OK and FL) and Dec MTD "—" for '
  + 'Sales/GC, while Sep/Oct looked normal. Measured live: qsr_daily_activity_rollup is frozen at '
  + '2026-11-17, so November had 17 of 30 days this year against all 30 last year '
  + '($5,048,216 / $8,918,764 = -43.4%, the exact on-screen number), while dar_rows held all 13 '
  + 'missing November days and every December day for all 27 stores.',
  'Root cause: the 2026-12-14 fix wired withDarAutoFallback only into loadQsrActSummary\'s HOURLY '
  + 'leg, which is reached only when the rollup-table probe fails. Any window reaching back before '
  + '11/17 still returns real rollup rows, so the rollup branch returned straight past every '
  + 'fallback. Same shape as the loadDailySales tail fix from the same sweep, which this branch '
  + 'never got.',
  'Fix: the rollup branch now fills ONLY the days after the newest rollup date (qsr_daily_activity -> '
  + 'LifeLenz DAR -> dar_rows via withDarAutoFallback), reusing one shared hourly-accumulation helper '
  + '(_accumulateQsrActHourlyRows) so tail rows have the identical shape as every other row. Days the '
  + 'rollup already covers are never touched. A healthy stream (newest day is yesterday or today) '
  + 'makes no extra requests, and the since-delta path is deliberately unchanged.',
  '4 new tests (dispatch-qsr-act-summary-rollup-tail-fill-2026-12-15.test.js) through the real '
  + 'loader; 2 of 4 fail against the pre-fix code, the other 2 are guards (healthy stream, delta path).',
  'Not changed: the Dec MTD FOB "—" is honest (FOB is a monthly manual upload with no December rows yet).',
]};
