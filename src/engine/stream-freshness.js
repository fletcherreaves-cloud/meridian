// @ts-nocheck
// ── Per-stream data freshness (#171) ─────────────────────────────────────────
// at-a-glance.js pooled every auto-synced feed into one array and took Math.max of the
// dates, so a staleness alert fired only when EVERY stream was stale at once. Two real
// outages proved this invisible for days: lifelenz_schedules dark 6 days (Aug 6-11,
// surfaced when someone noticed stale labor data) and sales_ledger_daily dark 5 days
// (Aug 12-16, surfaced only while debugging an unrelated blank tile, #346). #171's own
// body (written Aug 11) named sales_ledger_daily as the NEXT victim of the exact same
// pooling gap — it went dark five days later and nothing said a word.
//
// This module checks EACH stream independently and reports the worst one BY NAME, so
// "LifeLenz labor data is 6 days old" replaces a hardcoded "QSRSoft auto-sync may be
// down" that was already wrong (the array spans manual uploads and two email pipelines,
// not just QSRSoft).
//
// Streams enumerated from the LOADERS (App.js's setDs call sites), not from #171's own
// table — that table is stale by its own admission. As of this writing App.js has ALSO
// gained opsSalesMixRows/opsCashRows/opsLaborRows/opsServiceRows since #171 was filed.
// ✅ qsr_onhand / qsr_variance_stat CLOSED (task #137, 2026-11-10) — both now have a lightweight
// freshness probe (App.js's _stOnHandFreshness/_stVarianceFreshness, supabase.js's
// loadQsrOnHandFreshness/loadQsrVarianceStatFreshness — same single-{date}-row pattern as
// qsrInventorySummaryRows below) and real STREAMS entries ('onHand'/'variance'). This paragraph
// used to say qsr_onhand "stays out of STREAMS... rather than being silently assumed fresh" —
// that was true until this task; do not re-raise it. The full per-row loaders
// (loadQsrOnHand/loadQsrVarianceStat) are still deliberately NOT eager-loaded into ds district-
// wide at startup (unwindowed, period-keyed, no day-window param) — FOBEOMPanel and
// at-a-glance.js's CountFobPulseTile/EOMScoreboardTile still fetch their own panel-local copy
// on demand for the actual On-Hand/Variance numbers; only the freshness DATE is eager-loaded.
// ✅ qsr_product_mix CORRECTED 2026-12-13 (Batch 4 / Wren, owner: "need to work on reliable data
// stream" -- Panel Readiness triage). This paragraph used to argue pmixRows should stay OUT of
// STREAMS because it's a LAZY_FILL_SOURCES entry (metric-source.js) -- ds.pmixRows stays absent
// until a consumer calls ensureLazyFill('pmixRows'), same as auditRows/wasteRows. That reasoning
// is exactly the "unverified extrapolation... not a measurement" the qsrSalesQtrHourRows note
// below (added 2026-10-13) already disproved for an identically-lazy stream -- the
// Array.isArray guard in streamFreshness() already reads "field absent from ds" as "not loaded
// this session, no verdict," so adding a lazy-loaded stream here is SAFE, not a risk, exactly as
// qsrSalesQtrHour/qsrMcp below already prove. The real-world cost of leaving pmixRows out: its
// pull is ALSO paused for QSRSoft Operator Security Notice compliance (same QSR_COMPLIANCE_PAUSE
// as fob/ebos/onHand/etc below) -- confirmed live, service-role REST against qsr_product_mix,
// max(date) = 2026-11-15, nothing since the 2026-11-16 pause -- but because it was never a
// STREAMS entry, it never showed up in Stream Health, Data Manager, or the At-A-Glance "Loaded
// Data" strip at all. The ONLY staleness signal anywhere in the app was a small gray "Through
// 2026-11-15" date in the Pricing Engine toolbar and a "min → max" date range in the Product Mix
// panel's own toolbar -- both easy to miss, and both panels' subtitles still claimed
// "auto-pulled" unconditionally, actively misleading once the pull paused. Added below with the
// same paused:true/pausedReason pattern every other paused QSRSoft credential-login stream uses,
// and both consumer panels (labor-tools.js's ProductMixPanel, pricing-engine.js) now show an
// explicit paused banner instead of an unqualified "auto-pulled" claim -- see
// memory/finding-product-mix-stream-visibility-2026-12-13.md for the full writeup.
//
// qsrSalesQtrHourRows (Record Hour's quarter-hour stream) IS the exception -- added
// 2026-10-13 specifically so scheduled-pull-watchdog.mjs can retrigger its cron (checkStream
// requires a STREAMS entry; see scheduled-pull-registry.mjs's own comment on why the two
// stay in lockstep). This is SAFE for the client checklist too, not just tolerated: traced
// metric-source.js's lazy-fill setter directly -- ds[src] is never initialized to `[]`, it
// stays `undefined` until the loader resolves, so streamFreshness()'s own Array.isArray
// guard already skips this stream with "no verdict" for every session that hasn't opened
// Record Hour, exactly like pmixRows/auditRows/wasteRows would if they were added. The
// original note on THIS entry (pre-2026-10-13) claimed adding it "would misread every user
// who hasn't opened Record Hour as a stale/broken stream" -- that was never actually true of
// the guard above; it was an unverified extrapolation from the pmixRows precedent, not a
// measurement. Corrected here rather than left to mislead the next read.
//
// Manual `laborRows` is deliberately EXCLUDED — under the auto-first rule (CLAUDE.md)
// and #362, a stale device-local upload making the app look healthy is exactly
// backwards. A manual upload can mask staleness; it must never mask it FOR ITS OWN sake.
// opsPeaksRows is excluded too — #347/#345 dropped its eager load (zero consumers), so
// it's no longer in ds to check.

/** Grace beyond a stream's own cadence before it's flagged. Tuned to the owner's own
 *  framing ("a daily stream silent 2 days is an incident") — NOT the old hardcoded 14. */
export const WARN_GRACE_DAYS = 1;
export const CRIT_GRACE_DAYS = 3;

// Hour-granularity sibling of the day-based grace above (2026-12-02) — for a stream whose
// own real cadence is hours, not days. `lifelenzDar` (hourly) was carrying `cadenceDays:1`
// before this, the same default every genuinely-daily stream uses, so a real ~19-hour
// silent outage of its hourly pull never crossed even the WARN threshold (1 day + 1 day
// grace = 48h) — measured live, see memory/finding-lifelenz-dar-stale-threshold-2026-12-02.md.
// Same 1:3 warn:crit ratio as the day-based grace above, just scaled to the tighter unit an
// hourly stream actually needs — not an arbitrary pair of numbers.
export const WARN_GRACE_HOURS = 1;
export const CRIT_GRACE_HOURS = 3;

// key/label/dsField drive the check; cadenceDays sets the per-stream threshold — every
// current stream here is pulled daily (see CLAUDE.md's workflow table), but the shape
// supports a slower stream without borrowing a daily one's threshold, which is exactly
// the bug: a hardcoded 14-day window that was too loose for daily streams AND (had a
// slower stream ever been added) too tight for one paced weeks apart.
// `group` (added task #94, 2026-11-05) — the one place a stream's high-level category lives,
// so At-A-Glance's "Loaded Data" strip (groupFreshness() below) can summarize by category
// without a second, hand-maintained array mapping to drift out of sync the way the strip's own
// pre-existing 5-bucket union did (missing ~15 of these streams entirely, and masking a dead
// stream behind a fresh sibling within the same bucket — see groupFreshness()'s own header).
// Adding a new STREAMS entry should set a real `group`, not leave it undefined — an ungrouped
// stream is invisible to the strip, same silent-gap failure mode this field exists to close.
//
// `retired` (added 2026-12-17) marks the paused QSRSoft streams whose pulls were archived for good;
// see QSR_RETIRED_ON below. Everything in the next paragraph still applies to them.
// `paused`/`pausedReason` (added 2026-11-17) — every stream below marked `paused:true` is fed
// by a QSRSoft credential-login pull whose `schedule:` cron was deliberately commented out
// 2026-11-16 for Operator Security Notice compliance (memory/finding-qsrsoft-security-notice-
// 2026-11-16.md). Found the hard way: scheduled-pull-watchdog.mjs (this file's own STREAMS/
// PULL_REGISTRY as its source of truth) had NO awareness that a stream's silence was
// deliberate, so it kept treating every one of these as "should have run by now, didn't" and
// auto-retriggering the underlying workflow via workflow_dispatch — repeatedly undoing the
// pause on its own 30-min cadence (confirmed live: eBOS Purchases Pull's run history showed a
// workflow_dispatch by github-actions[bot] on 2026-11-17, with zero human involved). This flag
// is read two places: streamFreshness() below reports `severity:'paused'` instead of computing
// crit/warn/ok off staleDays (a deliberately silent stream isn't a staleness INCIDENT), and
// scheduled-pull-watchdog.mjs skips retriggering a paused stream entirely. Keep this list in
// sync with scripts/lib/scheduled-pull-registry.mjs's matching `paused` flags — src/__tests__/
// scheduled-pull-registry.test.js's cross-file guard enforces it both ways. RE-ADD none of
// these flags in the same PR that re-enables a workflow's `schedule:` block without ALSO
// removing them here — a stream whose pull is live again but still flagged `paused` would
// silently stop alerting on a REAL future outage.
// RETIRED 2026-12-17 (owner decision, after QSRSoft's Operator Security Notice of 2026-11-16): every
// stream below flagged `retired` was fed by a QSRSoft credential-login pull. Those workflows,
// scripts and the QSRSoft credential secrets were archived under archive/qsrsoft-login-pulls/
// (restore manual: its README.md; knowledge record: memory/archive-qsrsoft-login-pulls-2026-12-17.md).
// The tables and their data are untouched and every reader's fallback chain still works. `retired`
// keeps `paused:true` semantics (severity 'paused', never a stale alarm, never retriggered by the
// watchdog) and adds the date so Stream Health can show RETIRED instead of an outage.
const QSR_RETIRED_ON = '2026-12-17';
const QSR_RETIRED_REASON = "Retired 2026-12-17: QSRSoft login pulls stopped per QSRSoft's security notice (archived in archive/qsrsoft-login-pulls/; see memory/archive-qsrsoft-login-pulls-2026-12-17.md)";

// `vendor`/`what` (added task #Wren-1, 2026-12-04, for the new Stream Health panel) — every
// entry now carries a short vendor/method tag and a one-line plain description of the data,
// so a NEW page doesn't need a second hand-maintained table alongside this one (the exact
// drift this file's own header already warns about -- "enumerated from the LOADERS... not
// from #171's own table -- that table is stale by its own admission"). analytics.js's local
// SRC_INFO map (DataManagerPanel) still has its own, slightly different-shaped descriptions
// for the dsFields it renders -- left alone, not migrated, since unifying the two is a larger
// refactor than this addition and SRC_INFO covers a few manual-only streams STREAMS does not
// (laborRows/ctrlRows/opsRows/etc). This is the ONE place a stream's vendor/description lives
// for anything reading STREAMS directly (src/views/stream-health.js).
export const STREAMS = [
  { key: 'dar',         label: 'DAR (QSRSoft daily activity)', dsField: 'qsrActSummaryRows', cadenceDays: 1, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Hourly sales, drive-thru times and labor by store.' },
  // Added 2026-12-13 (Batch 4 / Wren) -- see this file's own qsr_product_mix comment above for
  // why this was missing and why it's safe to add despite being lazy-loaded (ds.pmixRows stays
  // absent until a panel calls ensureLazyFill('pmixRows'); streamFreshness()'s Array.isArray
  // guard already reads that as "not loaded this session, no verdict", same precedent as
  // qsrSalesQtrHour/qsrMcp below). `dateField` defaults to 'date', which matches
  // qsr_product_mix's real column (confirmed: a `dt` query 42703'd, `date` is the real column --
  // see supabase/schema-product-mix.sql's primary key). group:'sales' -- per-item sales facts,
  // same category as dar/qsrSalesQtrHour/qsrMcp, not foodcost (its margin-analysis CONSUMER,
  // Pricing Engine, lives in foodcost nav, but the underlying stream's own grain is sales).
  { key: 'pmix',        label: 'Product Mix',                  dsField: 'pmixRows',           cadenceDays: 1, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Per-item, per-price-point sales detail feeding the Product Mix dashboard and Pricing Engine margins.' },
  { key: 'fob',          label: 'FOB',                          dsField: 'qsrFobRows',        cadenceDays: 1, group: 'foodcost', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Food cost / P&L actuals and waste for the FOB workbook.' },
  // Task #137 — lightweight {date}-only probes (see this file's header comment above), the
  // same pattern as 'inventorySummary' below. On-Hand pulls hourly during the count window
  // (qsrsoft-onhand-pull.yml, gated to ~8a-10p CT) and at least once daily outside it; Variance
  // pulls on a daily 10:30 UTC slot (qsrsoft-variance-pull.yml) — both genuinely daily-cadence,
  // same cadenceDays:1 as every other daily stream here.
  { key: 'onHand',       label: 'QSRSoft On-Hand (EOM count progress)', dsField: 'qsrOnHandFreshnessRows', cadenceDays: 1, group: 'foodcost', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft (compliant email-report re-parse)', what: 'EOM physical-count progress — items counted so far this cycle.' },
  { key: 'variance',     label: 'QSRSoft Variance Stat (EOM diagnosis)', dsField: 'qsrVarianceFreshnessRows', cadenceDays: 1, group: 'foodcost', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft (compliant email-report re-parse)', what: 'EOM count variance / raw-item detail used to diagnose FOB swings.' },
  // 🔴 Shares the EXACT SAME chronic-staleness root cause as cashSheet/salesLedger below (own
  // open issue #944, since 2026-08-29, never muted) -- all three are parsed by the same
  // qsrsoft-email-parse.yml workflow, whose two daily baseline crons were being delivered by
  // GitHub's native scheduler many hours late (root-caused + fixed 2026-12-13, task #232 --
  // see cashSheet's comment below and memory/finding-qsrsoft-email-parse-dense-cron-collision-
  // 2026-12-13.md). Left unmuted here deliberately -- #944 was never escalated to task #232's
  // scope, and this fix should clear its staleness the same way it's expected to clear
  // cashSheet/salesLedger's; re-check #944 once that's confirmed rather than muting it too.
  // watchdogGraceHours on glimpse, lifelenzAttendance, employeePerformance (48) and complianceAudit, squadle (24), 2027-01-02: measured from
  // two months of landings. Yesterday's rows land 16:00 to 23:49 UTC (GitHub starts these pulls 6 to 10 hours after their cron time), so the
  // newest day is normally up to 72h old just before the next one lands; the two that carry today's date, up to 48h. A missed day still emails
  // the same evening, 6 PM Central. See src/__tests__/watchdog-real-arrival-limits-2027-01-02.test.js.
  { key: 'glimpse',      label: 'Daily Glimpse (email)',        dsField: 'glimpseRows',       cadenceDays: 1, watchdogGraceHours: 48, group: 'service', vendor: 'QSRSoft (emailed report)', what: 'Channel mix, OEPE/KVS speed-of-service and controls, parsed from the emailed Daily Glimpse report.' },
  // `notifyMuted`/`notifyMutedReason` (added 2026-12-13) -- distinct from `paused` above.
  // `paused` means "deliberately silent by design, not an incident at all" (severity never
  // computed as crit/warn, watchdog skips checking entirely). These two are the OPPOSITE: a
  // real, ongoing incident (task #232, open since 2026-09-15/2026-10-22, 1900+/1700+ GitHub
  // issue comments each) that IS still tracked -- stays crit/warn here, Stream Health still
  // shows it, scheduled-pull-watchdog.mjs still retriggers the workflow and comments on the
  // issue -- but stops PUSHING a notification about it (email) until the owner is ready to
  // work it, per the owner's own "dial back the alerts, this is overkill" request. Read only by
  // scheduled-pull-watchdog.mjs's checkStream(); streamFreshness()/worstStream() below are
  // UNCHANGED by this flag on purpose -- the in-app checklist/badges still show the real
  // severity, only the external push is silenced.
  // 🔴 ROOT-CAUSED + FIX SHIPPED 2026-12-13 (task #232) -- still left `notifyMuted:true` for
  // now, NOT because the cause is unknown anymore, but because recovery hasn't been OBSERVED
  // yet (this fix needs the owner to run supabase/schema-external-heartbeat-email-parse-
  // baseline-2026-12-13.sql, then a day or two of real GitHub Actions history to confirm the
  // two baseline crons are landing close to on time again) -- per this repo's own "don't tell
  // the owner something is probably fixed without verifying" rule. Root cause: NOT a vendor
  // email stoppage and NOT a parser bug -- qsrsoft-email-parse.yml's own extra `*/30 * * * *`
  // native schedule: entry (added 2026-11-29 for EOM acceleration, removed in this fix) was
  // hammering GitHub's per-workflow schedule queue 48x/day, and the workflow's two REAL daily
  // baseline crons (`0 18 * * *`/`0 21 * * *`, the only thing that produces an unconditional
  // parse outside the 3-day EOM window) were being delivered many hours late as a result --
  // measured directly from job logs: a `0 18` run landing at 08:44 UTC (9h+ late) and a `0 21`
  // run at 10:40 UTC (13h+ late) on consecutive mornings, both of which DID successfully upsert
  // real rows into cash_sheet_daily/sales_ledger_daily/daily_glimpse_daily once they ran --
  // proving ingestion and parsing were never the problem, only WHEN GitHub chose to fire the
  // trigger. Full measurement: memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md.
  // REMOVE notifyMuted on BOTH entries below (and re-check #944/glimpse above) once GitHub
  // Actions history shows the two baseline crons landing within ~1h of 18:00/21:00 UTC for a
  // few consecutive days post-deploy -- do not remove it preemptively just because the cause is
  // now understood.
  { key: 'cashSheet',    label: 'Cash Sheet (email)',           dsField: 'cashRows',          cadenceDays: 1, group: 'controls', vendor: 'QSRSoft (emailed report)', what: '3PO delivery mix, cash over/short and refunds, parsed from the emailed Cash Sheet report.', notifyMuted: true, notifyMutedReason: 'Task #232, GitHub issue #1531 -- root-caused + fix shipped 2026-12-13 (GitHub schedule-queue delay on this workflow\'s own baseline crons, see memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md); owner-run SQL (external-heartbeat-email-parse-baseline pg_cron job, id 9) applied live 2026-12-14 -- confirmed active, schedule 0 18,21 * * *. 2026-12-14 PM re-check (Supabase-backed, first full cycle): both baseline-heartbeat runs (18:00Z/21:00Z, SCHEDULE_CRON empty) fired exactly on time and upserted real rows into cash_sheet_daily; table max(date) advanced 2026-12-12 -> 2026-12-13 same day. Still muted -- one day of on-time landings is not yet the "a few days" bar this note itself sets, and the watchdog\'s own 40h threshold is naturally tight for a once/twice-daily EMAIL stream reporting the PRIOR day (its normal pre-next-run age can exceed 40h late in the day, which is what\'s happening right now -- see memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md\'s 2026-12-14 update for the re-measured cash O/S reconciliation too). Re-check again >= 2026-12-17 before un-muting.' },
  // Added 2026-12-15 -- the Operations Report SALES sheet (ops_sales_daily; Product Sales / All Net Sales / STW GC + LY + channels).
  // Fed by the same owner-uploaded Operations Report workbook the ops_report email handler already parses for ops_rows/ctrl_rows,
  // so it is as current as that upload (the owner drops it daily). notifyMuted: this is a brand-new stream with no landing
  // history yet; un-mute once a few daily landings are confirmed, like the Sales Ledger entry below.
  { key: 'opsSales',     label: 'Operations Report Sales sheet', dsField: 'opsSalesRows',      cadenceDays: 1, group: 'sales', vendor: 'QSRSoft (Operations Report upload/email)', what: 'Exact Product Sales, All Net Sales and STW GC per store-day with the report\'s own LY columns, plus channel sales/GC.', notifyMuted: true, notifyMutedReason: 'New stream (2026-12-15), no landing history yet -- un-mute after a few confirmed daily landings.',
    // quietUntilRows: an absent OR empty ds.opsSalesRows gives no verdict at all (never crit) until the stream has landed rows --
    // the table may not exist yet, and a manual-upload stream with no history is not a stale stream. noPullWatch: not in PULL_REGISTRY
    // on purpose -- the watchdog would open issues and dispatch qsrsoft-email-parse.yml for an empty table, and re-running that
    // workflow cannot fix a missed owner upload (sync-failure-watch already covers the workflow itself).
    quietUntilRows: true, noPullWatch: true },
  { key: 'salesLedger',  label: 'Sales Ledger (email)',         dsField: 'salesLedgerRows',   cadenceDays: 1, group: 'sales', vendor: 'QSRSoft (emailed report)', what: 'Digital/channel sales detail, parsed from the emailed Sales Ledger report.', notifyMuted: true, notifyMutedReason: 'Task #232, GitHub issue #1263 -- root-caused + fix shipped 2026-12-13 (GitHub schedule-queue delay on this workflow\'s own baseline crons, see memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md); owner-run SQL (external-heartbeat-email-parse-baseline pg_cron job, id 9) applied live 2026-12-14 -- confirmed active, schedule 0 18,21 * * *. 2026-12-14 PM re-check (Supabase-backed, first full cycle): both baseline-heartbeat runs (18:00Z/21:00Z, SCHEDULE_CRON empty) fired exactly on time and upserted real rows into sales_ledger_daily; table max(date) advanced 2026-12-12 -> 2026-12-13 same day. Still muted -- one day of on-time landings is not yet the "a few days" bar this note itself sets, and the watchdog\'s own 40h threshold is naturally tight for a once/twice-daily EMAIL stream reporting the PRIOR day (its normal pre-next-run age can exceed 40h late in the day, which is what\'s happening right now -- see memory/finding-qsrsoft-email-parse-dense-cron-collision-2026-12-13.md\'s 2026-12-14 update). Re-check again >= 2026-12-17 before un-muting.' },
  { key: 'opsCash',      label: 'Ops Cash Sheet',               dsField: 'opsCashRows',       cadenceDays: 1, group: 'controls', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Cash handling / over-short detail from the Operations Report pull.' },
  { key: 'opsLabor',     label: 'Ops Labor Summary',            dsField: 'opsLaborRows',      cadenceDays: 1, group: 'scheduling', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Labor hours and OT detail from the Operations Report pull.' },
  { key: 'opsService',   label: 'Ops Service Stats',            dsField: 'opsServiceRows',    cadenceDays: 1, group: 'service', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Speed-of-service stats from the Operations Report pull.' },
  { key: 'opsSalesMix',  label: 'Ops Sales Mix',                dsField: 'opsSalesMixRows',   cadenceDays: 1, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Channel/sales-mix detail from the Operations Report pull.' },
  // 🔴 FOUND LIVE 2026-11-30 (owner, looking at the Scheduling panel: "we are genuinely
  // missing data for Lifelenz") — the comment this replaces was WRONG. LifeLenz publishes a
  // FORWARD schedule too, so an unfiltered max reads as "fresh" right through an outage; the
  // claimed fix was "_latestDateOf clamps every stream to <=asOf" -- but that clamp does NOT
  // close the gap it claims to. `schedRows` is loaded with a `daysFwd=30` window and every
  // successful pull re-writes that whole forward window, so a row dated exactly "today"
  // already exists as long as the pull has run even ONCE in the last month -- clamping to
  // `<=asOf` only stops the max from reading into the FUTURE, it does nothing to stop that
  // pre-written "today" row (written by some PAST day's run, not today's) from passing the
  // clamp and reading as `staleDays: 0` regardless of whether today's pull actually ran.
  // Measured live: GitHub's own `schedule:` cron for lifelenz-pull.yml silently did not fire
  // ONCE on 2026-11-30 (confirmed via the Actions API -- zero runs of any kind before this was
  // found and manually dispatched), yet this stream's `date`-keyed freshness read exactly
  // "today" the whole time, 0 days stale. Same blind spot independently affected
  // scripts/lib/scheduled-pull-registry.mjs's server-side watchdog entry -- see that file's
  // matching comment for the measurement. Fix: key on `updatedAt` (loadLifeLenzSchedule's
  // `r.updated_at` passthrough, a plain write timestamp with no forward-date skew to clamp
  // away) instead of the schedule-date `date` field.
  { key: 'lifelenz',     label: 'LifeLenz labor/schedule',      dsField: 'schedRows',         dateField: 'updatedAt', cadenceDays: 1, group: 'scheduling', vendor: 'LifeLenz API', what: 'Published labor schedule — who is scheduled, when, at which store.' },
  // lifelenz_attendance_summary rows are keyed by period_end, which advances by one day per
  // daily pull run -- checkable the same way as every other daily stream above, via its
  // `date` field. See scripts/lifelenz-attendance-pull.mjs / supabase/schema-lifelenz-
  // attendance.sql (2026-09-06).
  { key: 'lifelenzAttendance', label: 'LifeLenz Attendance',    dsField: 'lifelenzAttendanceRows', cadenceDays: 1, watchdogGraceHours: 48, group: 'people', vendor: 'LifeLenz API', what: 'Rolling 28-day per-store attendance rollup (scheduled vs. worked).' },
  // Dated by when the pull last saved (updatedAt), not by the newest edit (occurredAt): on quiet days nobody edits a schedule, so the newest edit
  // read up to 89h old over New Year's while the pull ran every day for all 28 schedules (measured 2027-01-02). Each run re-saves 14 days of edits,
  // so updatedAt moves on every good run.
  { key: 'scheduleVariance', label: 'LifeLenz Schedule Variance', dsField: 'scheduleVarianceRows', dateField: 'updatedAt', cadenceDays: 1, group: 'scheduling', vendor: 'LifeLenz API (Data Explorer)', what: 'Per-edit schedule-change audit trail — who edited a published schedule and the hours/cost impact.' },
  // complianceAudit + employeePerformance read ONE-ROW max-date probes (App.js _stPeopleFreshness, supabase.js loadLifeLenz*Freshness), not the
  // rows: the rows themselves are deferred until a panel opens (2026-12-18 startup audit, lever 2) -- same shape/dateField, same verdict.
  { key: 'complianceAudit', label: 'LifeLenz Compliance Audit', dsField: 'complianceAuditFreshnessRows', dateField: 'shiftDate', cadenceDays: 1, watchdogGraceHours: 24, group: 'people', vendor: 'LifeLenz API (Data Explorer)', what: 'Labor-compliance violations (meal/rest break, minor-labor-law) with a $ cost per violation.' },
  { key: 'employeePerformance', label: 'LifeLenz Employee Performance', dsField: 'employeePerformanceFreshnessRows', dateField: 'periodEnd', cadenceDays: 1, watchdogGraceHours: 48, group: 'people', vendor: 'LifeLenz API (Data Explorer)', what: 'Per-employee reliability scorecard — attendance %, drop/pickup/swap activity, worked hours.' },
  // LifeLenz's own hourly Daily Activity Report (2026-11-17) -- standing in for the 'dar' entry
  // above (qsr_daily_activity_rollup, PAUSED for compliance) while that pull stays paused.
  // 🔴 FOUND LIVE 2026-12-13 (owner report: Live Ops showing stale DAR data, dispatch
  // finding-lifelenz-dar-watchdog-dateCol-2026-12-13.md) -- this entry used to read
  // `dateField: 'dt'`. `dt` IS the right join key for displaying this data (a derived business
  // date, 4am Central cutover), but it is a `date` column (supabase/schema-lifelenz-dar.sql),
  // day granularity only -- it does NOT move hour to hour the way an hourly-cadence freshness
  // check needs. Parsed as that day's midnight UTC, `staleHours` for a stream whose pull is
  // running PERFECTLY ON SCHEDULE still climbs from ~0 to >24h over the course of every single
  // day, blowing past this stream's own 4h (cadenceHours:1 + CRIT_GRACE_HOURS:3) threshold for
  // roughly 20 of every 24 hours -- a false-positive machine, not a real staleness signal. This
  // is exactly what buried the one REAL ~8-day outage (2026-12-02 -> 2026-12-10) in 500+ noise
  // escalation comments on GitHub issue #2114 (scheduled-pull-watchdog.mjs only retriggers ONCE
  // per incident, then just comments forever) -- nobody could tell real staleness from the daily
  // noise. Fix: key on `updatedAt` (camelCased `updated_at`, a real `timestamptz` the pull
  // script sets to `now()` on every row of every run -- src/lib/supabase.js's loadLifeLenzDar()
  // already maps it onto every row) instead of the business-date `dt` -- same fix pattern, same
  // reasoning, as the `lifelenz` schedule entry's own 2026-11-30 `updated_at` fix above.
  // Same `group:'sales'` as the paused QSRSoft 'dar' entry so this stream's own freshness is
  // checked independently (CLAUDE.md's per-stream, not pooled, staleness rule) without masking
  // or being masked by it.
  // cadenceHours (not cadenceDays) -- this pull genuinely runs hourly (lifelenz-dar-pull.yml's
  // own cron, '5 * * * *'), the one stream in this file that isn't daily. See
  // WARN_GRACE_HOURS/CRIT_GRACE_HOURS above for why cadenceDays:1 was wrong here.
  // `caveat` (2026-12-15, dispatch — production data check): re-measured directly against
  // sales_ledger_daily (an independent, unpaused source) for Dec 9-13 2026, since
  // metric-source.js's `sales`/`gc` chains have read `lifelenzDarDailyRows` as their 3rd
  // fallback since 2026-11-18 and it is effectively the PRIMARY live Net Sales/Guest Count
  // source district-wide right now (qsrActSummaryRows frozen since the Nov 17 compliance
  // pause). District-total comparison: 2026-12-09 net sales -39.8%, 2026-12-10 -34.9%,
  // 2026-12-11 -2.3%, 2026-12-12 -1.8%, 2026-12-13 -1.6% (lifelenz_dar vs sales_ledger_daily;
  // guest-count gap tracks the same shape). NOT a uniform ~15% bias and NOT a store-coverage
  // gap (both sources carried all 27/28 locs every day checked) — two of five days ran far
  // outside the ~1-2% variance memory/finding-lifelenz-dar-schema-2026-11-17.md's own
  // reconciliation measured, for a reason not yet root-caused. Per this repo's "measure it,
  // don't reason about it" + "don't silently fix the numbers" rules: this is a FLAG, not a
  // correction — no metric-source.js chain, weight, or stored value changes here. Re-measure
  // before trusting an absolute Net Sales/GC dollar figure sourced through this chain on a day
  // this hasn't been specifically checked; re-verify this exact comparison once a root cause is
  // found and clear this caveat only after re-measuring a clean run of days.
  { key: 'lifelenzDar', label: 'LifeLenz DAR', dsField: 'lifelenzDarRows', dateField: 'updatedAt', cadenceHours: 1, watchdogGraceHours: CRIT_GRACE_HOURS, group: 'sales', vendor: 'LifeLenz API', what: "LifeLenz's own hourly daily-activity feed — the compliant stand-in for QSRSoft's paused DAR pull.", caveat: 'Unreconciled accuracy gap measured 2026-12-15 (Dec 9-13: -40% to -2% vs an independent sales source, not yet root-caused) — treat an absolute Net Sales/GC figure sourced through this chain as unverified until re-checked.' },
  // ⚠️ LifeLenz Payroll Readiness (task #85, 2026-11-04) is DELIBERATELY NOT added to this
  // array yet. This file's own standing invariant test (stream-freshness.test.js's "thresholds
  // are per-stream cadence + grace, not the old hardcoded 14 days") requires cadenceDays to be
  // exactly 1 (daily) unless dateField==='month' (cadenceDays 31) -- a strict binary with no
  // middle tier. Payroll Readiness posts bi-weekly (~14-16 days), which fits neither bucket
  // correctly: cadenceDays:1 would false-alarm "critical" on every normal pay-period gap (a real
  // bug, not a test-passing nuisance), and cadenceDays:31/dateField:'month' doesn't match this
  // stream's real per-row date shape either. Rather than force a wrong value into a real
  // operational alert or loosen this invariant test unilaterally (outside this task's scope,
  // and the kind of change that deserves the owner's own call), the entry is left out until
  // either a third cadence tier is added here deliberately, or the real posting cadence is
  // confirmed live and this gets revisited. ds.payrollReadinessRows is a lazy-fill source
  // (metric-source.js; no longer loaded at startup, 2026-12-18) so a future freshness entry needs a max-date probe like the two above.
  //   { key: 'payrollReadiness', label: 'LifeLenz Payroll Readiness', dsField: 'payrollReadinessRows', dateField: 'payPeriodStart', cadenceDays: 16 },
  // Same reasoning, same precedent, for qsr_employee_pay_period_history (owner request
  // 2026-11-05, scripts/qsrsoft-pay-history-pull.mjs -- see supabase/schema-qsr-employee-
  // pay-history.sql's header). The pull is built and watched in sync-failure-watch.yml
  // ('QSRSoft Employee Pay History Pull'), but no client-side ds.payHistoryRows loader exists
  // yet (Phase 1 of this dispatch is get-the-data-flowing; wiring it into Pay Rate History as
  // the primary source, including a real ds loader, is a deliberately separate follow-on --
  // see memory/finding-qsr-employee-pay-history-2026-11-05.md). Uncomment once that loader
  // exists, with the real pay-period cadence (bi-weekly here, confirmed live) in mind, same
  // "don't force a wrong cadenceDays into a real alert" caution the payrollReadiness entry
  // above already states.
  //   { key: 'payHistory', label: 'QSRSoft Employee Pay History', dsField: 'payHistoryRows', dateField: 'periodStart', cadenceDays: 16 },
  // Closed 2026-09-13 -- previously a documented gap (memory/backlog-open-2026-09-06.md):
  // QSRSoft Inventory Summary Pull runs daily and is already watched in
  // sync-failure-watch.yml, but the table was fetched panel-locally by InventoryIntelligence
  // only, never loaded into ds at startup like every other STREAMS entry. ds.qsrInventorySummaryRows
  // is now populated by a dedicated lightweight freshness probe (App.js's
  // _stInventorySummaryFreshness / supabase.js's loadQsrInventorySummaryFreshness) -- a single
  // {date} row, not the full ~10.5k-row table, since this check only needs the newest sync time.
  { key: 'inventorySummary', label: 'Inventory Summary/Usage',  dsField: 'qsrInventorySummaryRows', cadenceDays: 1, group: 'foodcost', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Daily inventory usage/summary feeding Inventory Intelligence.' },
  // QSRSoft Native MCP Server pull (2026-11-16, the sanctioned OAuth2 alternative to credential-
  // login scraping -- supabase/schema-qsrsoft-mcp-reports.sql). Deliberately NOT paused -- this
  // is the compliant channel itself, not one of the 33 scraping scripts. Added here 2026-11-30
  // after its OAuth refresh token died silently for 13 days (invalid_grant/"session not found",
  // scripts/lib/qsrsoft-mcp-auth.mjs) with zero freshness monitoring anywhere to catch it -- the
  // schema file's own original comment ("nothing reads these tables yet... no STREAMS entry")
  // was correct about why it was left out at the time, but meant the very first real outage went
  // completely dark until a human happened to notice the Scheduling panel looked thin. `dsField`
  // is NOT yet populated by any App.js eager-load stage (no panel reads this data yet either) --
  // same precedent as `qsrSalesQtrHour` below: streamFreshness()'s own Array.isArray guard skips
  // a field that's simply absent from `ds`, so this entry is inert for the client-side checklist
  // until a real loader exists, but scheduled-pull-watchdog.mjs's matching PULL_REGISTRY entry
  // queries Supabase directly and gets REAL protection immediately, regardless of whether
  // anything in the app has started reading the data yet. `dt` is a genuine completed-day
  // business date here (not a forward-looking schedule field), so no updatedAt-style clamp
  // workaround is needed the way lifelenz_schedule's entry above needed one.
  // Each day's rows land the next morning about 5:30am CT, ~59h after the row date's midnight, so the watchdog's default 40h limit alarmed at
  // 10am every day (Dec 18-23 2026, all false). 62h stays quiet on a normal day and alarms the same morning if a pull is missed.
  { key: 'qsrMcp', label: 'QSRSoft MCP (Time Slice Summary)', dsField: 'qsrMcpTimeSliceRows', dateField: 'dt', cadenceDays: 1, watchdogGraceHours: 38, group: 'sales', vendor: 'QSRSoft Native MCP Server (OAuth2)', what: "Time Slice Summary + Service Time Statistics via QSRSoft's sanctioned OAuth2 API — the compliant alternative to credential-login scraping." },
  // ── Added 2026-09-16 (coverage audit) — 8 streams already eager-loaded into ds and consumed
  // by a live panel (Performance Reviews' auto-populate, One Pager, At-A-Glance's forecast) but
  // never covered here. Confirmed via a dedicated agent pass before adding, per this file's own
  // standing pattern of citing why each entry is safe to check, not just that a workflow exists.
  { key: 'ebos', label: 'eBOS Purchases', dsField: 'ebosRows', dateField: 'ebosPullDate', cadenceDays: 1, group: 'foodcost', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Vendor purchase/invoice detail (eBOS) feeding food-cost.' },
  // Derived precompute artifact (computed FROM already-covered streams like labor/DAR), not a
  // raw external pull -- "stale" here means a stale forecast cache, still a real thing to catch
  // (At-A-Glance's weekProjections uses it as the PRIMARY current-week source, falling back to
  // live forecastDay() only when missing/incomplete).
  { key: 'forecastWeekCache', label: 'Forecast Week Cache', dsField: 'forecastWeekCache', cadenceDays: 1, group: 'sales', vendor: 'Meridian (derived)', what: "Precomputed current-week forecast — not a raw external pull, a cache of Meridian's own model." },
  // The 6 "monthly" Performance-Review streams below all pull DAILY (workflows run on a daily
  // cron) but the pulled row is keyed by `month` ('YYYY-MM', from the DB's period_month column),
  // not a daily date -- new Date('2026-08') parses as that month's 1st. A daily-cadence
  // threshold against a value that only CHANGES once a month would false-alarm every single day
  // after the month's first ~4 days, even while the underlying daily pull is running fine and
  // refreshing that same row's other fields -- the exact trap the coverage audit flagged.
  // cadenceDays:31 means this only fires if the month value itself hasn't rolled over across a
  // full month boundary, i.e. the pull has been dead long enough to miss an entire period, not
  // "hasn't updated today" (which this row shape can't distinguish from "updated today, same
  // month as yesterday"). A coarser, monthly-grained signal, not a daily one -- correct for what
  // these rows actually are.
  { key: 'rosterStats', label: 'Roster Statistics', dsField: 'rosterStatsRows', dateField: 'month', cadenceDays: 31, group: 'people', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly headcount/roster statistics (incl. minor-labor counts).' },
  { key: 'rosterRoleCounts', label: 'Employee Roster', dsField: 'rosterRoleCounts', dateField: 'month', cadenceDays: 31, group: 'people', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly employee roster and role counts.' },
  { key: 'turnover', label: 'Turnover', dsField: 'turnoverRows', dateField: 'month', cadenceDays: 31, group: 'people', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly employee turnover rate.' },
  { key: 'digitalApp', label: 'Digital App', dsField: 'digitalAppRows', dateField: 'month', cadenceDays: 31, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly mobile-app order/usage stats.' },
  { key: 'mcdelivery', label: 'McDelivery', dsField: 'mcdeliveryRows', dateField: 'month', cadenceDays: 31, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly McDelivery (3P delivery) order stats.' },
  { key: 'shiftManager', label: 'Shift Manager', dsField: 'shiftManagerRows', dateField: 'month', cadenceDays: 31, group: 'scheduling', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Monthly Shift Manager app usage stats.' },
  // Added 2026-10-13 so scheduled-pull-watchdog.mjs can cover this cron -- see this file's
  // own comment above (near the pmixRows/auditRows/wasteRows exclusion note) for why this
  // is safe for the client checklist too. dateField defaults to 'date', which already
  // matches loadQsrSalesQuarterHour's row shape (src/lib/supabase.js) -- no override needed.
  { key: 'qsrSalesQtrHour', label: 'Record Hour (Quarter-Hour Sales)', dsField: 'qsrSalesQtrHourRows', cadenceDays: 1, group: 'sales', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'Quarter-hour granularity sales detail ("Record Hour").' },

  // ✅ Uncommented 2026-11-13 (task #105 Phase 2) — both client-side loaders now exist
  // (loadHmeDtRows/loadSquadleChecklistRecords, src/lib/supabase.js), wired into ds via
  // App.js's _stHmeDt/_stSquadle background stages. HME surfaces in dt-speedofservice.js;
  // Squadle's own consuming engine/panel is still a separate follow-on (its record is a raw
  // JSONB blob by design — see schema-squadle-checklist-records.sql) but its freshness is now
  // tracked like every other watched stream regardless.
  { key: 'hmeDt', label: 'HME Cloud (DT timer)', dsField: 'hmeDtRows', cadenceDays: 1, group: 'service', vendor: 'HME Cloud API', what: 'Drive-thru timer / DT timing data, all stations.' },
  { key: 'squadle', label: 'Squadle (food safety checklist)', dsField: 'squadleChecklistRows', cadenceDays: 1, watchdogGraceHours: 24, group: 'foodcost', vendor: 'Squadle API', what: 'Food-safety checklist tablet, item-level completion records.' },
  // Added 2026-11-15 — closes the gap memory/finding-security-events-reQuery-deny-2026-11-14.md
  // flagged ("this stream has no entry in STREAMS at all"). Lightweight single-{date}-row probe,
  // same pattern as 'onHand'/'variance' above (App.js's _stSecurityEventsFreshness,
  // supabase.js's loadQsrSecurityEventsFreshness). The pull deliberately never requests "today"
  // (same finding doc, round 3), so a healthy latest event_dt sits ~1 day behind `now` — still
  // well inside cadenceDays:1's WARN_GRACE_DAYS:1 (only warns past 2 days stale), so the standard
  // threshold is correct as-is for this stream, unlike the bi-weekly-cadence Payroll Readiness
  // entry commented out above.
  { key: 'securityEvents', label: 'QSRSoft Security Events', dsField: 'qsrSecurityEventsFreshnessRows', cadenceDays: 1, group: 'controls', paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON, vendor: 'QSRSoft API (credential-login)', what: 'POS security/loss-prevention events (voids, no-sales, overrides).' },
  // ⚠️ Register Audit (audit_rows) was ADDED here 2026-11-17 during the paused-stream freshness
  // audit, then REVERTED the same day once the full suite caught what the audit itself missed:
  // every STREAMS entry is required (scheduled-pull-registry.test.js's own two-directional guard)
  // to have a matching PULL_REGISTRY entry naming a real GitHub Actions workflow file, because
  // that registry exists specifically so scheduled-pull-watchdog.mjs can re-dispatch a dead
  // AUTOMATED pull. Register Audit has no automated pull at all — it is a manual Excel/CSV
  // upload (SRC_INFO.auditRows = 'Register Audit export', src/views/analytics.js) — so there is
  // no workflow to name and forcing an entry in here would either fabricate one (the watchdog
  // would 404 trying to re-dispatch it) or require loosening scheduled-pull-registry.test.js's
  // invariant unilaterally, neither of which is the right fix for a manual stream. Register
  // Audit's real, correct freshness visibility is Data Manager's own per-row coverage table
  // (calcCov over ds.auditRows) — already live, already accurate — not this file. Same
  // "don't force a stream that doesn't fit the shape" precedent as the commented-out
  // payrollReadiness/payHistory entries above, just discovered the hard way instead of in
  // advance. See memory/finding-freshness-audit-paused-streams-2026-11-17.md for the corrected
  // writeup.
];

// Display metadata for groupFreshness() -- icon/label per group, in the strip's render order.
// 'people' is new (2026-11-05): the LifeLenz HR-adjacent streams (attendance, compliance audit,
// employee performance, roster/turnover) never fit Sales/Scheduling/Service/Controls/FOB
// cleanly, and forcing them into one of those would just recreate the "doesn't actually belong
// here" problem the strip existed to fix.
export const GROUPS = [
  { key: 'sales',      label: 'Sales',      icon: '💰' },
  { key: 'scheduling',  label: 'Scheduling', icon: '📅' },
  { key: 'service',     label: 'Service',    icon: '⚡' },
  { key: 'controls',    label: 'Controls',   icon: '🔒' },
  { key: 'foodcost',    label: 'FOB',        icon: '🍟' },
  { key: 'people',      label: 'People',     icon: '👥' },
];

const _toMs = d => {
  if (d == null) return NaN;
  const ms = d instanceof Date ? d.getTime() : new Date(d).getTime();
  return ms;
};

/** Latest date in `rows` that is <= asOf (ms), or null if none. `dateField` defaults to
 *  'date' -- override for a stream whose rows carry a different field (e.g. 'month' for
 *  the roster/turnover/digital-app family below, which key by a 'YYYY-MM' period_month
 *  rather than a daily date; new Date('2026-08') parses fine as the first of that month). */
// Memory (2026-12-17 white-screen incident): streamFreshness runs in At a Glance's render path (every render, every group), and this
// scan converted EVERY row of ~40 streams (hundreds of thousands of rows) through _toMs each time -- ~340 MB of short-lived allocation
// in a 30 s second-open window.  The maximum date of an unchanged array does not change, so it is cached per array (WeakMap; keyed
// on the array identity + its length + the date field).  Only the "is anything in the future of asOf" question depends on asOf: when
// the cached all-rows maximum is <= asOf the answer is exactly the old scan's; otherwise (a future-dated row exists) fall back to it.
const _maxCache = new WeakMap(); // rows -> Map(dateField -> { n, maxMs })
function _latestDateOf(rows, asOfMs, dateField = 'date') {
  if (rows && typeof rows === 'object' && rows.length > 200) {
    let m = _maxCache.get(rows); if (!m) { m = new Map(); _maxCache.set(rows, m); }
    let e = m.get(dateField);
    if (!e || e.n !== rows.length) {
      let mx = null;
      for (const r of rows) { const ms = _toMs(r && r[dateField]); if (!isNaN(ms) && (mx === null || ms > mx)) mx = ms; }
      e = { n: rows.length, maxMs: mx }; m.set(dateField, e);
    }
    if (e.maxMs === null) return null;
    if (e.maxMs <= asOfMs) return new Date(e.maxMs);
  }
  let best = null;
  for (const r of rows || []) {
    const ms = _toMs(r && r[dateField]);
    if (isNaN(ms) || ms > asOfMs) continue;
    if (best === null || ms > best) best = ms;
  }
  return best === null ? null : new Date(best);
}

/**
 * Per-stream freshness as of `asOf` (Date, defaults to now).
 * Returns one entry per STREAMS row: { key, label, latestDate, staleDays, severity }.
 *   severity: 'ok' | 'warn' | 'crit' | 'paused'
 *   staleDays: Infinity when the stream has never resolved a date in `ds` at all —
 *              distinguished from "ds[dsField] isn't loaded yet" by only counting a
 *              stream that HAS an array present (even if every row's date is unusable);
 *              a field that's simply absent from ds (not yet loaded this session) is
 *              skipped, not reported as an incident.
 *   'paused' (added 2026-11-17): a STREAMS entry with `paused:true` is deliberately silent
 *   (QSRSoft compliance pause, see this file's STREAMS comment) — staleDays is still
 *   computed and returned for display ("last real data: Nov 16"), but severity is always
 *   'paused', never crit/warn/ok, since a deliberately silent stream is not a staleness
 *   INCIDENT. worstStream() below treats 'paused' the same as 'ok' (never the worst stream).
 */
export function streamFreshness(ds, asOf = new Date()) {
  const asOfMs = asOf.getTime();
  const out = [];
  for (const s of STREAMS) {
    const rows = ds ? ds[s.dsField] : undefined;
    if (!Array.isArray(rows)) continue; // not loaded into ds this session — no verdict
    // Duet third-check card 9 (2026-12-15): while App.js is still filling ds (`ds.streamsLoading`),
    // an EMPTY array means "this stream's fetch hasn't landed yet", not "this stream has never
    // delivered a date". Treating the two the same made the Data Status tile name whichever stream's
    // array happened to still be empty at that render ("Stale (LifeLenz) / is an unknown amount of
    // time old" on one load, "Stale (Daily Glimpse (email))" on the next, with nothing actually
    // wrong). A non-empty array whose dates are all unusable is still reported — only the
    // genuinely-not-yet-arrived case is held back, and only until App.js flips the flag off.
    if (rows.length === 0 && ds && ds.streamsLoading === true) continue;
    if (rows.length === 0 && s.quietUntilRows) continue;   // never-landed brand-new stream: no verdict (see opsSales)
    const latestDate = _latestDateOf(rows, asOfMs, s.dateField);
    const staleDays = latestDate ? Math.floor((asOfMs - latestDate.getTime()) / 864e5) : Infinity;
    // staleHours is additive (2026-12-02) -- always computed, from the same latestDate, so an
    // hour-cadence stream's severity (and any consumer that wants finer display precision than
    // staleDays rounds down to) has a real number to work from instead of "0d" hiding a genuine
    // multi-hour gap.
    const staleHours = latestDate ? (asOfMs - latestDate.getTime()) / 3.6e6 : Infinity;
    let severity;
    if (s.paused) {
      severity = 'paused';
    } else if (s.cadenceHours != null) {
      const warnAt = s.cadenceHours + WARN_GRACE_HOURS;
      const critAt = s.cadenceHours + CRIT_GRACE_HOURS;
      severity = staleHours > critAt ? 'crit' : staleHours > warnAt ? 'warn' : 'ok';
    } else {
      const warnAt = s.cadenceDays + WARN_GRACE_DAYS;
      const critAt = s.cadenceDays + CRIT_GRACE_DAYS;
      severity = staleDays > critAt ? 'crit' : staleDays > warnAt ? 'warn' : 'ok';
    }
    out.push({ key: s.key, label: s.label, latestDate, staleDays, staleHours, severity, pausedReason: s.paused ? s.pausedReason : null, retired: s.retired || null });
  }
  return out;
}

// Canonical severity→color, shared by every stale-dot badge in the app (Data Manager's
// staleDot in analytics.js, At-A-Glance's "Loaded Data" strip, and task #137's new per-panel
// On-Hand/Variance badges) so a new badge never invents its own color scale. Same three hex
// values analytics.js's staleDays-based stalenessColor() already used (≤3d/≤10d/>10d) — this
// just makes the mapping reusable off a STREAMS severity instead of a raw day count. 'paused'
// is a neutral slate blue, distinct from ok/warn/crit's green/amber/red — it is not a severity
// ranking, just a different state entirely (added 2026-11-17, QSRSoft compliance pause).
export function severityColor(severity) {
  if (severity === 'paused') return '#64748b';
  return severity === 'crit' ? '#ef4444' : severity === 'warn' ? '#f59e0b' : '#10b981';
}

// 'paused' ranks BELOW 'ok' (not absent from the map) so groupFreshness()'s per-group worst-of
// scan below can never have a paused sibling mask a real crit/warn/ok verdict from an unpaused
// one in the same group -- an undefined rank (from a severity missing off this map entirely)
// would make every `_SEV_RANK[sev] > _SEV_RANK[worstSeverity]` comparison involving it NaN,
// i.e. always false, letting whichever severity happened to be seen first "win" regardless of
// real priority. See memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md.
const _SEV_RANK = { crit: 2, warn: 1, ok: 0, paused: -1 };

/**
 * The single worst stream, or null if every loaded stream is 'ok' (or none are loaded
 * yet — same as the old code's "no data" being a separate, already-handled case).
 * Ties broken by staleDays (most stale first), then by STREAMS order.
 */
/**
 * One named stream's own freshness entry, for a panel badge that only cares about a stream
 * or two (task #137's On-Hand/Variance badges) rather than the whole checklist. Returns null
 * when that stream isn't loaded into ds this session — same "no verdict yet" contract as
 * streamFreshness() itself, so a badge can render nothing instead of a false stale dot before
 * the probe resolves.
 */
export function streamByKey(ds, key, asOf = new Date()) {
  return streamFreshness(ds, asOf).find(s => s.key === key) || null;
}

// Shared "N days old" / "N hours old" phrase for a streamFreshness()/worstStream() entry.
// 2026-12-10 fix (owner report, live production: "Action required — LifeLenz DAR is 0 days
// old" flagged critical). Every alert-text call site that read `f.staleDays` unconditionally
// (At-A-Glance's autoItems/ruleComment) collapsed an hour-cadence stream's real staleness into
// Math.floor's day-level rounding -- lifelenzDar's own crit threshold trips at just 4 hours
// stale (cadenceHours:1 + CRIT_GRACE_HOURS:3), which is "0 days" under that rounding every
// single time it goes critical, producing exactly this nonsensical "0 days old" alert. Mirrors
// src/views/stream-health.js's own ageLabel() display convention (hours under 24, days
// otherwise) -- that panel already got this right; the alert-text call sites hadn't adopted it.
// 2026-12-15 (dispatch, production data check, owner report: "LifeLenz labor/schedule is
// Infinity days old") -- this had no guard for the Infinity case at all (unlike
// stream-health.js's sibling ageLabel(), which already special-cases it as "no usable date
// yet"). A stream whose `ds[dsField]` IS loaded (an array) but every row's dateField is
// null/unparseable never resolves a latestDate, so streamFreshness() returns staleDays:Infinity
// -- and `Infinity > 0` is true, so this function happily returned the literal string
// "Infinity days". Every call site builds a "<label> is <staleAgeText> old/stale" sentence
// (At-A-Glance's autoItems/ruleComment), so the fix keeps that same fragment contract but
// returns a phrase that still reads sanely plugged into it, instead of a numeric literal that
// can never legitimately be the day count of anything.
export function staleAgeText(f) {
  if (!f) return '';
  if (f.staleDays === Infinity) return 'no date received yet';
  if (f.staleDays > 0 || f.staleHours == null) return f.staleDays + (f.staleDays === 1 ? ' day' : ' days');
  const hrs = Math.max(1, Math.round(f.staleHours));
  return hrs + (hrs === 1 ? ' hour' : ' hours');
}

const _fmtDay = d => (d instanceof Date ? d : new Date(d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * The predicate half of every "<source> ... old" alert sentence, built from one streamFreshness()
 * entry: names how old it is AND the last good date, or says plainly that no date has been
 * received. Never "an unknown amount of time" (Duet third-check card 9) — that phrase came from
 * dropping an Infinity staleDays into a "<label> is X old" template. Call sites append their own
 * tail:   worst.label + ' ' + staleSentence(worst, 'old') + ' — auto-sync may be down'
 *   finite   → "is 3 days old (last good data Dec 12)"
 *   Infinity → "has no date received yet"
 */
export function staleSentence(f, adj = 'old') {
  if (!f) return '';
  if (f.staleDays === Infinity || !f.latestDate) return 'has no date received yet';
  return 'is ' + staleAgeText(f) + ' ' + adj + ' (last good data ' + _fmtDay(f.latestDate) + ')';
}

export function worstStream(ds, asOf = new Date()) {
  const all = streamFreshness(ds, asOf);
  let worst = null;
  for (const s of all) {
    if (s.severity === 'ok' || s.severity === 'paused') continue;
    if (!worst || _SEV_RANK[s.severity] > _SEV_RANK[worst.severity] ||
        (_SEV_RANK[s.severity] === _SEV_RANK[worst.severity] && s.staleDays > worst.staleDays)) {
      worst = s;
    }
  }
  return worst;
}

// Normalize a row's loc the same way every other cross-stream store count in this app does --
// a zero-padded "0003708" and bare "3708" must count as one store, not two.
const _normLoc = (loc) => { const n = parseInt(loc, 10); return isNaN(n) ? String(loc) : String(n); };

/**
 * One entry per GROUPS category that has at least one loaded stream, driving At-A-Glance's
 * "Loaded Data" strip (task #94, 2026-11-05). Replaces that strip's own pre-existing 5-bucket
 * hand union of raw ds arrays, which had two real bugs: (1) ~15 of the streams above were never
 * represented in ANY bucket at all (everything added since the strip was first built), and (2)
 * unioning several streams' rows into one date range let a fresh sibling hide a dead stream
 * within the same bucket -- the exact #171 pooling bug this file's own STREAMS-level check
 * already exists to prevent, just reintroduced one layer up. Driving the strip off this
 * function instead means every STREAMS entry (present and future, as long as it's given a
 * `group`) is automatically covered, and a stale stream's severity survives being grouped with
 * fresher siblings -- `worstSeverity` is the WORST of the group's members, never masked by one
 * good one, while `minDate`/`maxDate`/`rowCount`/`storeCount` still describe the union (the
 * useful "what's actually in here" info the old strip showed), computed once here instead of
 * copy-pasted into the view.
 *
 * Returns: { group, label, icon, minDate, maxDate, rowCount, storeCount, worstSeverity }[].
 * A group with no loaded stream this session is omitted entirely (same "not yet loaded, no
 * verdict" reading streamFreshness() itself uses) rather than rendered as a false "Not loaded"
 * for a stream nobody has opened yet.
 */
export function groupFreshness(ds, asOf = new Date()) {
  const asOfMs = asOf.getTime();
  const perStream = new Map(streamFreshness(ds, asOf).map(s => [s.key, s]));
  const out = [];
  for (const g of GROUPS) {
    const members = STREAMS.filter(s => s.group === g.key);
    let minMs = null, maxMs = null, rowCount = 0;
    const locs = new Set();
    let worstSeverity = null;
    let anyLoaded = false;
    for (const s of members) {
      const rows = ds ? ds[s.dsField] : undefined;
      if (!Array.isArray(rows)) continue;
      anyLoaded = true;
      rowCount += rows.length;
      const dateField = s.dateField || 'date';
      for (const r of rows) {
        const ms = _toMs(r && r[dateField]);
        // 2026-12-10 fix (owner report, live production: "Sales: Dec 31, 25 – Dec 15, 26",
        // a future maxDate) -- this loop used to have no asOf clamp at all, unlike
        // _latestDateOf()/streamFreshness() above, which already skip `ms > asOfMs`. Measured
        // live against every table feeding the 'sales' group (lifelenz_dar, sales_ledger_daily,
        // qsr_daily_activity_rollup, qsr_sales_mix, qsr_mcp_time_slice_summary) at the time of
        // the report: none had a row past Dec 9-10, 2026, so the future date was a stale local
        // cache (OPFS/IndexedDB; per CLAUDE.md, client cache is fallback-only, not source of
        // truth), not a live data corruption -- but a stale or future-skewed row (the same
        // "forward-dated 'today' row" class #171/lifelenz_schedule's own comment above already
        // documents for the scheduling group) should never be able to make this badge claim data
        // exists past right now, whatever produced it. Same exclusion for a future minMs -- an
        // un-clamped start bound is just as nonsensical as an un-clamped end bound.
        if (!isNaN(ms) && ms <= asOfMs) {
          if (minMs === null || ms < minMs) minMs = ms;
          if (maxMs === null || ms > maxMs) maxMs = ms;
        }
        if (r && r.loc != null) locs.add(_normLoc(r.loc));
      }
      const sev = perStream.get(s.key)?.severity;
      if (sev && (!worstSeverity || _SEV_RANK[sev] > _SEV_RANK[worstSeverity])) worstSeverity = sev;
    }
    if (!anyLoaded) continue;
    out.push({
      group: g.key, label: g.label, icon: g.icon,
      minDate: minMs !== null ? new Date(minMs) : null,
      maxDate: maxMs !== null ? new Date(maxMs) : null,
      rowCount, storeCount: locs.size, worstSeverity: worstSeverity || 'ok',
    });
  }
  return out;
}
