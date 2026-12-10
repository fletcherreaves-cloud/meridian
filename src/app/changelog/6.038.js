// @ts-nocheck
export default {version:'6.038', date:'2026-12-10', changes:[
  'DAR 3-tier auto-first fallback — owner report: Speed of Service showed "No DT data found" for ' +
  '12/09/2026. Root cause (confirmed live against qsr_daily_activity, not re-derived): QSRSoft\'s ' +
  'own credential-login DAR pull (qsrsoft-dar-pull.yml) has been schedule-paused since 2026-11-16 ' +
  'for QSRSoft Operator Security Notice compliance — a DELIBERATE, owner-directed pause, not an ' +
  'outage, and this change does not touch, dispatch, or nudge that workflow in any way. ' +
  'loadDailyActivity()/App.js\'s refreshDar() already fell back to LifeLenz DAR for this gap ' +
  '(task #187), but that 2-tier chain lived as a one-off at those two call sites only — every ' +
  'other reader of qsr_daily_activity\'s raw hour-slot station data queried the table directly ' +
  'with no fallback at all, loadDtHistory (Speed of Service\'s loader) among them. ' +
  'New shared helper, src/lib/supabase.js\'s withDarAutoFallback + darRowsToDailyActivityShape: ' +
  'tier 1 is the caller\'s own already-run qsr_daily_activity query (kept first-choice, since it ' +
  'could resume at any time); tier 2 is lifelenz_dar via the existing lifelenzDarToDailyActivityShape ' +
  '(task #187); tier 3 (new) is dar_rows, the in-app Data Manager\'s manual DAR upload (also ' +
  'dual-written by the email-parse watcher\'s \'dar-manual\' handler per the 2026-12-03 ' +
  'qsr_dar_manual/dar_rows reconciliation) — chosen over qsr_dar_manual because that reconciliation ' +
  'already dual-writes into dar_rows and dar_rows has the broader, already-reconciled consumer ' +
  'base. Each tier is used only when every tier before it is empty for the window; an optional ' +
  'hourSlots filter keeps a narrow-scoped caller\'s fallback tiers from silently widening its own ' +
  'small-payload promise. Wired into loadDailyActivity (completed to 3 tiers), loadDtHistory, ' +
  'loadDaypartActivity, loadOepeHourlyActivity, loadDailyActivityRange, ' +
  'loadDailyActivityRangeForStore, App.js\'s refreshDar (completed to 3 tiers), and ' +
  'morning-brief.js\'s useBriefDarByLoc (a known leftover gap flagged in ' +
  'memory/finding-liveops-lifelenz-dar-fallback-2026-11-21.md\'s own "Scope not covered" section). ' +
  'dt-speedofservice.js (Speed of Service) gets the full consumer-side treatment too: ' +
  'accumulateStation/stationAvgSec now fold in the fallback tiers\' already-finished per-hour ' +
  'seconds (_llOepeSec/_llR2pSec/_llKvsSec for LifeLenz, _mdOepeSec/_mdR2pSec for the manual ' +
  'upload — no manual KVS equivalent exists, left honestly unset, not approximated) whenever a ' +
  'bucket has zero real raw-component legs to sum, same transaction-weighted methodology ' +
  'signals.js\'s aggregateByStore already uses for the identical gap; a bucket mixing real and ' +
  'fallback rows still prefers the real components. A new banner names which fallback source(s) ' +
  'are in view and which fields are honestly real vs "—". ' +
  'Deliberately left untouched (reasons in the PR, not just here): the daily-rollup-based ' +
  'qsr_daily_activity_rollup readers (loadQsrActSummary and loadDailySales\'s own rollup-first ' +
  'path) — a separate table/problem shape, out of this dispatch\'s scope — and the single-store ' +
  'sales-only Launch Planner readers (loadDailySalesForStore/loadHourlySalesForStore/ ' +
  'loadQuarterHourSalesForStore), which exist for comparable-store historical ramp shaping, not ' +
  'live ops monitoring. New tests: 17 for the shared helper + shape converter (each tier ' +
  'individually, the full chain with tier1/tier2/both empty, hourSlots/loc/date-window filtering, ' +
  'and two real call sites — loadDtHistory and loadDailyActivityRangeForStore) plus 5 exercising ' +
  'the real DTSpeedOfServicePanel against fallback-tagged rows (all-LifeLenz, all-manual, a mixed ' +
  'real+fallback bucket, the banner text, and the still-genuinely-empty case).',
]}
