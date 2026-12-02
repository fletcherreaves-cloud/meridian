// @ts-nocheck
export default {version:'5.877', date:'2026-12-01', changes:[
  '**FOB/Food Cost rows no longer look ~20-30 days stale right after a real upload.** ' +
  '`parseFOBData()` read the FOB sheet\'s own date/month column literally — but that column ' +
  'always carries the FIRST day of the covered month (confirmed against two of the owner\'s ' +
  'real exports, one column labeled "Month", one "Date", both holding 2026-11-01 for a row ' +
  'covering all of November), since the FOB sheet is inherently one row per store per month, ' +
  'never a genuinely daily shape. That made "today minus the 1st of the month" look stale ' +
  'even on the day of upload. Fixed by normalizing the date to that month\'s LAST day — the ' +
  'real as-of date for a row covering the whole month.',
]};
