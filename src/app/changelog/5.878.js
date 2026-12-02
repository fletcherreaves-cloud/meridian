// @ts-nocheck
export default {version:'5.878', date:'2026-12-02', changes:[
  '**The Incidents tab stopped manufacturing duplicate/false entries from the Data Completeness ' +
  'checker (`scripts/check-data-completeness.mjs`).** Two bugs: (1) an ongoing outage whose front ' +
  'kept getting backfilled one day at a time had its `date_start` creep forward every run, which ' +
  'inserted a brand-new incident row instead of extending the existing one — one real outage ' +
  '(store 0044689/Lindsay) had piled up 44 duplicate open rows this way. Fixed by detecting when ' +
  'a newly-computed gap overlaps or touches an existing OPEN incident for the same store/stream ' +
  'and re-dating that row in place instead of inserting a second one. (2) `qsr_service_stats`/ ' +
  '`qsr_daily_activity` are currently under the QSRSoft compliance pause (CLAUDE.md, 2026-11-16) ' +
  '— every day since has no rows for either stream, by design, not by outage — and the checker ' +
  'had no idea, so it wrote a fresh "missing" incident for every store on every paused day ' +
  '(confirmed: ~95 of the Incidents tab\'s 102 rows were exactly this one wave). Fixed by reusing ' +
  'the same pause flag the Data Manager\'s freshness checklist already trusts to skip generating ' +
  'new incidents for a paused stream — the recovery pass that CLOSES an incident once it\'s fully ' +
  'backfilled still runs regardless, since an incident opened before the pause can still close. ' +
  'Also removed the 46 already-accumulated duplicate rows caused by bug (1) directly in ' +
  'production — total open incidents dropped from 102 to 56.',
]};
