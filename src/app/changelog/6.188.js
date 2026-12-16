// @ts-nocheck
export default {version:'6.188', date:'2026-12-16', headline:'A re-uploaded Daily Activity Report now replaces the day instead of being skipped.', changes:[
  'Owner report: Dec 15 sales stopped after the 9 AM hour. Measured cause: an upload saved only DAR rows whose store, date and hour were new. '
  + 'The 8:59 AM partial export had already saved every hour slot (mostly $0), so the full file re-uploaded the next morning saved 0 rows. '
  + 'dar_rows held about a sixth of the day\'s sales until a server parse ran.',
  'Second measured cause: a quarter-hour export and an hourly export of the same store-day both stayed in dar_rows, so Dec 12-14 summed to about '
  + '1.75x the real day (2,592 rows per day instead of 648).',
  'Fix: a DAR file now replaces each store-day it covers as a set, in memory (mergeDS) and in both database writers (the in-app save and the '
  + 'server email parse, for qsr_dar_manual and dar_rows). Each writer upserts first and only then removes hour slots the new file does not carry, '
  + 'so a failed save never leaves a day emptier. Shared rule in src/utils/dar-replace.js.',
  'Speed data: the daily MCP pull now runs when yesterday is missing from either speed table, even inside its 24-hour cadence (a pause still wins), '
  + 'and counts business days in Central time with the 4 AM cutover. Its GitHub tick landed about 18 hours late on Dec 15 and the cadence gate then '
  + 'skipped. A pg_cron backstop (supabase/schema-external-heartbeat-qsrsoft-mcp-pull-2026-12-16.sql) is written but not applied.',
  'Not changed: rows already stacked for Dec 12-14 stay as they are. A fresh upload or parse of those days now removes the extra hour slots; '
  + 'a one-time cleanup is a separate, owner-approved step.',
]};
