// @ts-nocheck
export default {version:'6.168', date:'2026-12-16', headline:'Momentum Watch now judges the most recent closed weeks and never presents an old window as current.', changes:[
  'Owner report: "the momentum watch is not current. list Nov 10-17" -- the orange banner at the top of the app was headlining a sales swing '
  + 'for a window that ended a month ago, with no sign that it was old.',
  'Root cause (traced, then reproduced in a test with the old entry point): the alarm read one array of daily sales and used each row\'s own '
  + 'last-year column. Every day after the 2026-11-17 QSRSoft DAR pause comes from the fallback tail (LifeLenz / the manual DAR upload), which '
  + 'carries no last-year numbers. The alarm drops any week with no last-year base, so the newest week it could still judge was the last one the '
  + 'paused pull had stamped, the week ending Nov 17. The freshness guards could not see it either: the rows themselves run to yesterday, so '
  + 'the "frozen data" grey-out and the DAR-paused pill read "fine" while the comparison was a month old.',
  'Fix: the alarm now resolves current and last-year per store per day through the same auto-first, matched-day resolver the vs-LY panels use '
  + '(auto DAR, then Sales Ledger, then LifeLenz, manual only as last-resort fill; last year from the row itself, the ledger, then the 364-day-back '
  + 'DAR slice). Weeks are calendar weeks anchored on the last closed business day (4am to 4am), and a week counts only when all seven days have '
  + 'both a current and a last-year value, so a partial week is never compared against a full base. Detection thresholds and the detector are unchanged.',
  'Staleness: a window that ended more than 7 days before the last closed business day is not shown as current. If no recent window can be judged '
  + 'the banner hides and a small muted line says why ("no full recent week with last-year numbers to compare yet, so it is not checking the latest days") '
  + 'instead of going silent. As defense in depth the banner itself now says '
  + '"window ended N days ago, not current" and greys out ("old window") if it is ever handed an old window.',
  'Freshness is now measured over the same legs the alarm reads (newest current-value day per store), not one array\'s row dates, and the alarm '
  + 'recomputes when the last-year slice or any auto-first leg finishes loading. View As Role scoping is preserved.',
  'Review fixes: a week that is missing a day of current or last-year sales is now a break in the series, so a streak or its date range only spans '
  + 'adjacent weeks (weeks ending Dec 8 and Nov 24 can no longer read "2 weeks running"); and the guest-count legs only count on days the sales legs counted, '
  + 'with no guest figure for a week that is missing a guest day rather than a partial-day ratio.',
  'Not changed: the detection math and thresholds, acknowledgement keys, the critical-swing modal, the AI context, and the other panels that '
  + 'read the same daily rows.',
]};
