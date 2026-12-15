// scripts/lib/scheduled-pull-registry.mjs — GitHub-workflow/Supabase wiring for
// scripts/scheduled-pull-watchdog.mjs (dispatch #210).
//
// src/engine/stream-freshness.js's STREAMS array stays the single source of truth for
// WHICH streams are critical (and their cadence) — it is what At-A-Glance's own
// freshness checklist reads. But STREAMS is keyed by a browser-side `dsField` (a field
// on the app's in-memory `ds` object, populated by an App.js loader from a Supabase
// table with its own column names) — a GitHub Actions watchdog has no `ds` and needs to
// query Supabase directly, plus know which .yml workflow file to re-dispatch. Neither
// of those exists on a dsField, so this is a small, ADDITIVE mapping keyed by the same
// `key` field STREAMS already uses, rather than a second hand-maintained list of which
// streams matter (src/__tests__/scheduled-pull-registry.test.js asserts the two files'
// key sets are identical in both directions, so they can't drift apart the way #171's
// duplicated stream lists did).
//
// `dateCol` is the column read for "how fresh is this table" (DATE grain — all current
// streams are daily).
//
// 🔴 FOUND LIVE 2026-11-30 (owner, looking at the Scheduling panel: "we are genuinely
// missing data for Lifelenz") — `clampToToday` did NOT fix the forward-schedule skew it
// claims to. lifelenz-pull.mjs writes a `daysFwd=30`-day forward window on every
// successful run, so as long as the pull has EVER run in the last month, a row dated
// exactly "today" already exists in `lifelenz_schedule` -- written by whichever PAST day's
// run last touched the forward window, not by a run that actually happened today. Clamping
// `order by date desc` to `<= today` stops the read from drifting INTO the future, but it
// does nothing to stop that pre-written "today" row from passing the clamp and reading as
// `staleHours: 0` regardless of whether today's pull ran at all. Measured live: GitHub's own
// `schedule:` cron for `lifelenz-pull.yml` silently did not fire ONCE on 2026-11-30 (zero
// runs of any kind between 00:00 UTC and ~19:30 UTC, confirmed via the Actions API -- the
// exact "best-effort, can be silently dropped" failure mode this watchdog exists to catch),
// yet `select date from lifelenz_schedule where date <= '2026-11-30' order by date desc
// limit 1` still returned `'2026-11-30'` (today), because 2026-11-29's run had already
// written that date as part of ITS OWN forward window the day before. staleHours computed
// as ~19.5h against a 40h threshold -- nowhere close to tripping, and in fact this can NEVER
// trip as long as the pull has run at least once in the last `daysFwd` days, however long
// the real outage runs. The result: ~15 of 28 stores never got their week-of-Dec-2 schedule
// pulled, and neither this watchdog nor stream-freshness.js's own client-side check (same
// clamp-to-asOf reasoning, same blind spot -- see that file's `lifelenz` STREAMS entry for
// the matching fix) ever alarmed.
//
// Fix: read `updated_at` instead of `date` for this one stream -- a plain timestamptz the
// pull script already sets to `now()` on every row of every run (confirmed:
// scripts/lifelenz-pull.mjs's buildRows()), so it reflects "when did a pull last actually
// write this table", immune to the forward-date skew entirely. `clampToToday` is now
// unnecessary (an `updated_at` write time has no future-dated-row problem to clamp away)
// and has been removed from this entry.
// QSRSoft Operator Security Notice compliance pause (2026-11-16) -- mirrors
// src/engine/stream-freshness.js's own QSR_COMPLIANCE_PAUSE constant/comment. STREAMS'
// `paused` flag is the one checkStream() actually reads (so the watchdog stops retriggering
// these even if this file's own flag were somehow missing), but this mirror keeps the fact
// discoverable from this file too, and src/__tests__/scheduled-pull-registry.test.js asserts
// the two never disagree per key -- see memory/finding-qsrsoft-security-notice-2026-11-16.md.
const QSR_COMPLIANCE_PAUSE = 'QSRSoft Operator Security Notice compliance pause (2026-11-16) — see memory/finding-qsrsoft-security-notice-2026-11-16.md';

export const PULL_REGISTRY = {
  dar:         { table: 'qsr_daily_activity_rollup', dateCol: 'dt',   workflowFile: 'qsrsoft-dar-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // Added 2026-12-13 (Batch 4 / Wren) -- mirrors src/engine/stream-freshness.js's new 'pmix'
  // STREAMS entry. Confirmed live: qsr_product_mix's real date column is `date`, not `dt`
  // (a `dt` probe 42703'd) -- matches qsrsoft-pmix-pull.yml's own workflow name exactly.
  pmix:        { table: 'qsr_product_mix',           dateCol: 'date', workflowFile: 'qsrsoft-pmix-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  fob:         { table: 'qsr_fob',                   dateCol: 'date', workflowFile: 'qsrsoft-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  glimpse:     { table: 'daily_glimpse_daily',       dateCol: 'date', workflowFile: 'qsrsoft-email-parse.yml' },
  cashSheet:   { table: 'cash_sheet_daily',          dateCol: 'date', workflowFile: 'qsrsoft-email-parse.yml' },
  salesLedger: { table: 'sales_ledger_daily',        dateCol: 'date', workflowFile: 'qsrsoft-email-parse.yml' },
  opsSales:    { table: 'ops_sales_daily',          dateCol: 'date', workflowFile: 'qsrsoft-email-parse.yml' },
  opsCash:     { table: 'qsr_cash_sheet',            dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  opsLabor:    { table: 'qsr_labor_summary',         dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  opsService:  { table: 'qsr_service_stats',         dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  opsSalesMix: { table: 'qsr_sales_mix',             dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  lifelenz:    { table: 'lifelenz_schedule',         dateCol: 'updated_at', workflowFile: 'lifelenz-pull.yml' },
  lifelenzAttendance: { table: 'lifelenz_attendance_summary', dateCol: 'period_end', workflowFile: 'lifelenz-attendance-pull.yml' },
  scheduleVariance: { table: 'lifelenz_schedule_variance', dateCol: 'occurred_at', workflowFile: 'lifelenz-schedule-variance-pull.yml' },
  complianceAudit: { table: 'lifelenz_compliance_audit', dateCol: 'shift_date', workflowFile: 'lifelenz-compliance-audit-pull.yml' },
  employeePerformance: { table: 'lifelenz_employee_performance', dateCol: 'period_end', workflowFile: 'lifelenz-employee-performance-pull.yml' },
  // LifeLenz's own hourly DAR (2026-11-17), standing in for the paused 'dar' entry above while
  // QSRSoft's own DAR pull stays paused for compliance.
  // 🔴 FOUND LIVE 2026-12-13 -- dateCol used to be the derived `dt` business date (4am Central
  // cutover). `dt` is a `date` column, day granularity only, and does not advance hour to hour
  // the way an hourly-cadence (`cadenceHours:1`, STREAMS' `watchdogGraceHours: CRIT_GRACE_HOURS`
  // = 4h threshold) freshness check needs -- parsed as that day's midnight UTC by
  // computeStalenessFromHours, `staleHours` for this stream reads >4h stale for roughly 20 of
  // every 24 hours EVEN WHEN THE PULL IS RUNNING PERFECTLY ON SCHEDULE. That turned this
  // watchdog's own one-retrigger-then-comment-forever escalation path into a false-positive
  // machine that buried the one real ~8-day outage (2026-12-02 -> 2026-12-10) inside 500+ noise
  // comments on GitHub issue #2114 -- see memory/finding-lifelenz-dar-watchdog-datecol-2026-12-13.md.
  // Fix: `updated_at`, a real `timestamptz` the pull script sets to `now()` on every row of
  // every run (same column STREAMS' dateField now reads too, via its camelCase `updatedAt`) --
  // same fix pattern as the `lifelenz` entry's own 2026-11-30 `updated_at` fix below.
  lifelenzDar: { table: 'lifelenz_dar', dateCol: 'updated_at', workflowFile: 'lifelenz-dar-pull.yml' },
  // dateCol is updated_at (a timestamptz), not a DATE column -- qsr_inventory_summary's rows
  // are period(month)-keyed, not daily-dated (see stream-freshness.js's own comment on this
  // key), so the app-side freshness probe and this watchdog entry both read the same "when
  // did this table last get written" signal instead of a business date that doesn't exist
  // per-row. Measured live 2026-09-13: the whole daily batch shares one updated_at value and
  // it moves forward with each day's pull, so `order by updated_at desc limit 1` works
  // identically to every dateCol entry above.
  inventorySummary: { table: 'qsr_inventory_summary', dateCol: 'updated_at', workflowFile: 'qsrsoft-inventory-summary-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // Added 2026-11-10 (task #137, On-Hand/Variance freshness badges) -- same reasoning as
  // inventorySummary just above: qsr_onhand/qsr_variance_stat are period-keyed, not daily-dated,
  // so dateCol is the updated_at timestamptz both tables' pull scripts set on every batch upsert
  // (same signal the app-side lightweight freshness probes read, src/lib/supabase.js's
  // loadQsrOnHandFreshness/loadQsrVarianceStatFreshness).
  onHand:   { table: 'qsr_onhand',       dateCol: 'updated_at', workflowFile: 'qsrsoft-onhand-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  variance: { table: 'qsr_variance_stat', dateCol: 'updated_at', workflowFile: 'qsrsoft-variance-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // Added 2026-09-16 (coverage audit) -- see stream-freshness.js's own comment on these same 8
  // keys for why the 6 monthly ones use period_month as dateCol, not a daily date column.
  ebos:              { table: 'qsr_ebos_daily',       dateCol: 'date',         workflowFile: 'qsrsoft-ebos-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  forecastWeekCache: { table: 'forecast_week_cache',  dateCol: 'dt',           workflowFile: 'forecast-week-precompute.yml' },
  rosterStats:       { table: 'roster_statistics',    dateCol: 'period_month', workflowFile: 'qsrsoft-roster-stats-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  rosterRoleCounts:  { table: 'roster_role_counts',   dateCol: 'period_month', workflowFile: 'qsrsoft-employee-roster-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  turnover:          { table: 'turnover_monthly',     dateCol: 'period_month', workflowFile: 'qsrsoft-turnover-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  digitalApp:        { table: 'digital_app_monthly',  dateCol: 'period_month', workflowFile: 'qsrsoft-digital-app-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  mcdelivery:        { table: 'mcdelivery_monthly',   dateCol: 'period_month', workflowFile: 'qsrsoft-mcdelivery-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  shiftManager:      { table: 'shift_manager_monthly',dateCol: 'period_month', workflowFile: 'qsrsoft-shift-manager-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // Added 2026-10-13 after a real measured incident: this workflow's very first scheduled
  // cron opportunity (10:00 UTC, 2026-10-13) silently never fired -- confirmed live via the
  // GitHub Actions API (zero event:"schedule" runs in its history), the exact "should have
  // run by now, silently didn't" failure mode this watchdog exists to catch. No clampToToday
  // needed -- unlike lifelenz, this table never carries a future-dated row.
  qsrSalesQtrHour: { table: 'qsr_sales_quarter_hour', dateCol: 'dt', workflowFile: 'qsrsoft-sales-quarter-hour-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // task #105 Phase 2 (2026-11-13) -- hmeDt/squadle just left stream-freshness.js's commented-
  // out placeholder state (now real STREAMS entries), so the watchdog needs these two now too.
  hmeDt:   { table: 'hme_dt_daily',              dateCol: 'dt', workflowFile: 'hme-cloud-pull.yml' },
  squadle: { table: 'squadle_checklist_records', dateCol: 'dt', workflowFile: 'squadle-pull.yml' },
  // Added 2026-11-15 -- closes the gap memory/finding-security-events-reQuery-deny-2026-11-14.md
  // flagged (qsr_security_events had no STREAMS entry at all; see that file's own new entry).
  // dateCol is event_dt (the real business date, same column the app-side lightweight probe
  // reads, src/lib/supabase.js's loadQsrSecurityEventsFreshness), not updated_at -- unlike
  // onHand/variance above, this table IS daily-dated per row, so the real business date is the
  // more honest freshness signal than whatever incidental write last touched updated_at.
  securityEvents: { table: 'qsr_security_events', dateCol: 'event_dt', workflowFile: 'qsrsoft-security-events-pull.yml', paused: true, pausedReason: QSR_COMPLIANCE_PAUSE },
  // QSRSoft Native MCP Server pull (2026-11-16) -- the sanctioned OAuth2 channel, deliberately
  // NOT paused. Added 2026-11-30 after its refresh token died silently for 13 days
  // (invalid_grant/"session not found") with no watchdog coverage at all to catch it -- see
  // stream-freshness.js's matching STREAMS entry for the full incident. `dt` is a genuine
  // completed-day business date (not forward-looking), so this needs no clampToToday/updated_at
  // workaround. NOTE: a retrigger here only re-dispatches the workflow -- if the real cause is a
  // dead refresh token (the actual failure mode this time), the retrigger will fail again and
  // escalate to the usual "needs a human look" issue, since there is no automated way to redo
  // the interactive OAuth consent. See memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md
  // for the manual recovery procedure.
  qsrMcp: { table: 'qsr_mcp_time_slice_summary', dateCol: 'dt', workflowFile: 'qsrsoft-mcp-pull.yml' },
};
