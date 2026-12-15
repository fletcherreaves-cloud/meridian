// @ts-nocheck
export default {version:'6.133', date:'2026-12-15', changes:[
  'Production data check (2026-12-15): re-verified every finding directly against Supabase/live '
  + 'code before fixing, per CLAUDE.md\'s "measure it, don\'t reason about it" rule.',
  '"LifeLenz labor/schedule is Infinity days old" -- stream-freshness.js\'s staleAgeText() had no '
  + 'guard for a loaded-but-dateless stream (streamFreshness() returns staleDays:Infinity, and '
  + '`Infinity > 0` is true), unlike stream-health.js\'s sibling ageLabel() which already '
  + 'special-cased it. Now reads a sane phrase instead of the literal word "Infinity".',
  '"No FOB data" on the Count & FOB Pulse tile despite qsr_fob carrying real data through Dec '
  + '14 -- variance-trace.js\'s fobDailyTrace() coerced a "fob-contributors" manual snapshot\'s '
  + 'missing prod_sales_amt (deliberately left NULL since 2026-12-01, not a wrong proxy) into a '
  + 'real $0 sales day, so the tile divided real $ cost by a fabricated $0 denominator for any '
  + 'window landing entirely on contributors-only rows. Now distinguishes "no usable sales '
  + 'figure" from a true $0 day, and the tile widens its lookback (up to 60 days) instead of '
  + 'reporting nothing when the immediate window has no usable sales day.',
  'fob_rows had 27 rows dated 2026-12-31, uploaded 2026-12-04 -- 27 days in the future. '
  + 'parseFOBData()\'s month-end-date normalization (added 2026-12-01 for a different bug) had '
  + 'no ceiling, so a row naming the CURRENT, still-in-progress month projected to a future '
  + 'month-end. Now clamps to today; backfilled the 27 live bad rows to their real upload date.',
  'Momentum Watch banner headlined a 4-week-old alert with contradictory wording -- a one-week '
  + 'swing\'s title read unconditionally "this week" even once its feed (QSRSoft DAR, '
  + 'compliance-paused since 2026-11-17) had been frozen for weeks, directly contradicting the '
  + 'real week-ending date already shown in the same item\'s detail text. swingItem() now names '
  + 'that real date either way. Separately, the MOMENTUM WATCH bar itself now greys out (tone '
  + 'muted, same treatment the freshness badge already uses) and says "(frozen data)" once its '
  + 'underlying feed is crit-stale, instead of headlining a month-old swing with full new-alert '
  + 'visual weight.',
  'District View\'s "Data Status" tile said "Live" the instant ANY data loaded this session, '
  + 'with zero regard for per-stream staleness. Now wired to the same worstStream() check '
  + 'At-A-Glance\'s own freshness badges already use -- reads "Stale (<stream>)"/"Delayed '
  + '(<stream>)" with the real offending stream named, never "Live" while a real (unpaused) '
  + 'stream is behind; a deliberately paused QSRSoft-compliance stream never counts as the worst.',
  'inv_count_sessions/qsr_onhand_item_history both froze 2026-11-17 while qsr_onhand itself '
  + 'kept getting fresh data through the 2026-11-28 manual-upload fallback -- confirmed live. '
  + 'Root cause: that fallback only ever wrote the rolling-latest qsr_onhand table, never the '
  + 'two append-only history tables the (now-paused) automated pull\'s own '
  + 'deriveSessionRows()/deriveItemHistoryRows() build, so Weekly Count Status / the Variance '
  + 'Trace drill-down went blind to real counting activity happening through the fallback. The '
  + 'manual \'onhand\' handler (qsrsoft-email-parse.mjs) now re-reads the full post-upsert '
  + 'qsr_onhand snapshot per (loc,period) and feeds it through the SAME derivation functions the '
  + 'automated pull uses (now also exported from qsrsoft-onhand-pull.mjs), writing both history '
  + 'tables.',
  'check-data-completeness.mjs\'s STREAMS had zero coverage for two active, unpaused daily '
  + 'streams: hme_dt_daily (confirmed live covering only 24 of 27 active stores, permanently '
  + 'missing 0035242/0037566/0044689) and lifelenz_dar (now the PRIMARY live Net Sales/Guest '
  + 'Count source district-wide while qsrActSummaryRows stays frozen for the compliance pause). '
  + 'Both added, reusing the existing per-(loc,date) completeness-ledger machinery verbatim -- a '
  + 'permanently-missing store now surfaces as a real, sustained open incident instead of going '
  + 'completely unwatched.',
  'lifelenz_dar\'s own measured accuracy gap is now flagged, not silently corrected: re-measured '
  + 'district-total net sales against sales_ledger_daily (an independent, unpaused source) for '
  + 'Dec 9-13 2026 -- -39.8%/-34.9%/-2.3%/-1.8%/-1.6%, not a uniform bias and not a store-'
  + 'coverage gap, two of five days far outside the ~1-2% variance a prior reconciliation '
  + '(memory/finding-lifelenz-dar-schema-2026-11-17.md) measured, root cause not yet found. '
  + 'Flagged as an unreconciled `caveat` on the stream\'s stream-freshness.js entry and surfaced '
  + 'visibly in Stream Health -- no metric-source.js chain, weight, or stored value changes.',
  'Confirmed NOT bugs on direct re-measurement, so left untouched: pull_schedule_config being '
  + 'empty is the documented default (no owner cadence overrides set yet, by design); '
  + 'peaks_rows has no automated pull at all (a client-upload-only engine since #347/#345 '
  + 'dropped its eager load), so its Dec 10 staleness is an unrefreshed manual upload, not an '
  + 'outage to watch; data_completeness_incidents\' silence over the Nov 14-17 pause window is '
  + 'checkStream()\'s own deliberate pausedKey suppression working exactly as designed and '
  + 'already tested (dispatch-completeness-paused-coalescing-2026-12-02.test.js), not a missed '
  + 'incident.',
  'Confirmed still-open, deliberately left for a separate follow-up PR rather than rushed here: '
  + 'loadDailySales/loadDailySalesForStore/loadHourlySalesForStore (smart-targets.js, '
  + 'yearly-projections.js) and loadVisitDAR (graded-visits.js) still read the paused '
  + 'qsr_daily_activity_rollup/qsr_daily_activity tables directly with no DAR-fallback wiring. '
  + 'v6.038 (2026-12-10) explicitly deferred the first three ("a separate table/problem shape, '
  + 'out of this dispatch\'s scope"); loadVisitDAR is a new, narrower finding (a graded visit '
  + 'dated after the pause gets empty operational context, no fallback).',
  'Guest Voice (SMG/Qualtrics), DoorDash and Uber Eats re-confirmed manual/email-only with no '
  + 'clean self-service API on offer -- checked live table dates (smg_comments max 2026-11-22, '
  + 'qsr_delivery_transactions_daily max 2026-12-03, doordash_transactions last updated '
  + '2026-12-04, matching the dispatch\'s own figures) against the existing deep research in '
  + 'memory/finding-smg-reporting-api-2026-09-05.md and memory/finding-delivery-mix-manual-only-'
  + 'sourcing-2026-11-13.md -- nothing new to build.',
  'Tests: 10 new/extended test files, each exercising the real call site (CountFobPulseTile, '
  + 'SwingAlarm, DistrictGrid, StreamHealthPanel) the fix is meant to change, not just the '
  + 'underlying engine function in isolation.',
]};
