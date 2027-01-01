// @ts-nocheck
// Catalog of every schedule-triggered GitHub Actions workflow in .github/workflows/, for the
// Settings → 🔄 Data Pulls panel (owner request 2026-12-02; see memory/project-pull-frequency-
// control-2026-12-02.md for the full design). Keyed by workflowFile -- the actual lever GitHub
// Actions operates at is one cron per workflow file, not one row per STREAMS entry, since a
// single workflow can feed several STREAMS/PULL_REGISTRY keys at once (e.g. qsrsoft-ops-pull.yml
// feeds cash-sheet, service-stats, and sales-mix in one run).
//
// Measured directly against .github/workflows/*.yml, 2026-12-02 (`grep` each file's real
// `schedule:` block, not inferred) -- do not hand-edit cronTickMinutes without re-measuring the
// workflow's actual cron, since a stale value here would let the panel offer a cadence the
// workflow literally cannot deliver without a code deploy.
//
// `cronTickMinutes`: the FASTEST this workflow can mechanically ever run without editing its
// YAML (a deploy) -- GitHub Actions cron itself can never be live-edited, so a cadence faster
// than this floor is not offered by the panel. `defaultCadenceMinutes`: this stream's own
// intended cadence today (usually == cronTickMinutes for a once-a-day pull, since there is no
// slower-but-still-useful default worth assuming). `selfGated`: true for a handful of
// already-hourly workflows whose SCRIPT picks which runs actually do work, using its own
// org_config-stored hour-of-day -- a DIFFERENT, pre-existing config surface from this panel's
// pull_schedule_config table; for these, only the pause toggle from this panel is meaningful
// (changing "cadence" here would fight their own internal gate), not the cadence selector.
// `wiredForSelfGating`: true once scripts/<script>.mjs actually calls
// scripts/lib/pull-schedule-config.mjs's isDueToRun() near the top of main() -- Phase 1 of this
// feature wires a small proof-of-concept set (see memory file); the rest is mechanical
// (one isDueToRun() call per script) but deliberately deferred to keep this PR reviewable.
export const PULL_CATEGORIES = Object.freeze({
  sales: 'Sales & Service Data',
  labor: 'Labor & Scheduling',
  inventory: 'Inventory & Food Safety',
  forecasting: 'Forecasting & Analysis',
  notifications: 'Scheduled Notifications',
  content: 'External Content',
  compliance: 'QSRSoft (Retired 2026-12-17)',
});

// Pros/cons are written per CATEGORY, not per the 60 individual streams below -- this repo's
// own "measure it, don't reason about it" standing rule means a specific $-cost or API-quota
// number per stream would be a guess dressed as a measurement. These are the real, general
// tradeoffs that apply to any stream in that category; the panel shows them next to whichever
// cadence control a stream actually has.
export const CATEGORY_TRADEOFFS = Object.freeze({
  sales: {
    faster: 'Fresher sales/service numbers on Live Ops, At-A-Glance and SAGE sooner after they happen.',
    slower: 'Less GitHub Actions usage and fewer vendor API calls; numbers lag further behind real time.',
  },
  labor: {
    faster: 'Schedule/attendance/compliance changes show up in Labor Tools and coaching views sooner.',
    slower: 'Less GitHub Actions usage; a same-day schedule change may not be visible until the next run.',
  },
  inventory: {
    faster: 'Food-safety checklists and inventory baselines reflect reality sooner.',
    slower: 'Less load on the source system; a flagged issue may sit unnoticed longer.',
  },
  forecasting: {
    faster: 'Forecast/accuracy/calibration figures reflect the latest data sooner.',
    slower: 'These are compute jobs over data that itself usually only refreshes once a day -- running them faster than their inputs change burns compute without changing the answer.',
  },
  notifications: {
    faster: "These already run hourly and pick their own send time internally (see each stream's own send-time setting) -- this panel's cadence control doesn't apply to them; only pause does.",
    slower: 'Pausing stops the send entirely until unpaused.',
  },
  content: {
    faster: 'Local news / YouTube mentions surface sooner after being published.',
    slower: 'Less load on the source feeds/API; a mention may take longer to appear.',
  },
  compliance: {
    faster: 'Not applicable -- these pulls were retired 2026-12-17 (archived to archive/qsrsoft-login-pulls/) after the 2026-11-16 QSRSoft Operator Security Notice and cannot be resumed from this panel.',
    slower: 'Not applicable.',
  },
});

const S = (overrides) => ({ selfGated: false, wiredForSelfGating: false, relatedStreamKeys: [], ...overrides });

export const PULL_CATALOG = Object.freeze([
  // ── Sales & service data ──────────────────────────────────────────────────
  S({ workflowFile: 'lifelenz-dar-pull.yml', label: 'LifeLenz DAR (hourly)', category: 'sales',
    description: "LifeLenz's own hourly Daily Activity Report -- sales, transactions, service-time fields; the active fallback for Live Ops and Movers while QSRSoft's own DAR stays compliance-paused.",
    cronTickMinutes: 60, defaultCadenceMinutes: 60, relatedStreamKeys: ['lifelenzDar'], wiredForSelfGating: true }),
  S({ workflowFile: 'qsrsoft-mcp-pull.yml', label: 'QSRSoft Native MCP (Time Slice + Service Time)', category: 'sales',
    description: "Pulls QSRSoft's new OAuth2 Native MCP Server -- one of the vendor's own sanctioned alternatives named in the 2026-11-16 security notice, not the paused credential-login scraping.",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['qsrMcp'], wiredForSelfGating: true }),
  S({ workflowFile: 'qsrsoft-email-parse.yml', label: 'QSRSoft emailed reports (Sales Ledger, Daily Glimpse, Cash Sheet)', category: 'sales',
    description: 'Parses the CSVs QSRSoft emails daily into sales_ledger_daily/daily_glimpse_daily/cash_sheet_daily -- an emailed report, not credential-login scraping, so unaffected by the compliance pause.',
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['salesLedger'] }),
  S({ workflowFile: 'hme-cloud-pull.yml', label: 'HME Cloud (drive-thru timer)', category: 'sales',
    description: 'Pulls HME Cloud drive-thru timing data for every store.',
    cronTickMinutes: 120, defaultCadenceMinutes: 120 }),

  // ── Labor & scheduling ─────────────────────────────────────────────────────
  S({ workflowFile: 'lifelenz-pull.yml', label: 'LifeLenz labor/schedule', category: 'labor',
    description: "LifeLenz's core labor/scheduling sync.",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['lifelenz'] }),
  S({ workflowFile: 'lifelenz-attendance-pull.yml', label: 'LifeLenz attendance summary', category: 'labor',
    description: 'Attendance summary pull.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['lifelenzAttendance'], wiredForSelfGating: true }),
  S({ workflowFile: 'lifelenz-schedule-variance-pull.yml', label: 'LifeLenz schedule variance', category: 'labor',
    description: 'Scheduled-vs-actual variance pull.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['scheduleVariance'], wiredForSelfGating: true }),
  S({ workflowFile: 'lifelenz-compliance-audit-pull.yml', label: 'LifeLenz compliance audit', category: 'labor',
    description: 'Labor-law compliance audit pull.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['complianceAudit'], wiredForSelfGating: true }),
  S({ workflowFile: 'lifelenz-employee-performance-pull.yml', label: 'LifeLenz employee performance', category: 'labor',
    description: 'Per-employee performance metrics pull.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440, relatedStreamKeys: ['employeePerformance'], wiredForSelfGating: true }),
  S({ workflowFile: 'lifelenz-payroll-readiness-pull.yml', label: 'LifeLenz payroll readiness', category: 'labor',
    description: 'Payroll-readiness check pull.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440, wiredForSelfGating: true }),
  S({ workflowFile: 'lifelenz-people-pull.yml', label: 'LifeLenz people/roster (weekly)', category: 'labor',
    description: 'Weekly roster/people sync.', cronTickMinutes: 10080, defaultCadenceMinutes: 10080 }),

  // ── Inventory & food safety ────────────────────────────────────────────────
  S({ workflowFile: 'eom-snapshot.yml', label: 'EOM baseline snapshot', category: 'inventory',
    description: "Freezes every store's FOB/variance/on-hand state into eom_snapshots each morning so the EOM Change Monitor can diff against it -- pure Supabase read/write, no vendor auth needed.",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'squadle-pull.yml', label: 'Squadle food-safety checklist', category: 'inventory',
    description: 'Squadle food-safety checklist tablet, item-level daily records.',
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),

  // ── Forecasting & analysis ─────────────────────────────────────────────────
  S({ workflowFile: 'forecast-rolling-capture.yml', label: 'Forecast rolling capture', category: 'forecasting',
    description: "Captures each day's forecast snapshot for later accuracy scoring.", cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'forecast-week-precompute.yml', label: 'Forecast week precompute', category: 'forecasting',
    description: 'Precomputes the coming week\'s forecast cache.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'hourly-projection-accuracy.yml', label: 'Hourly projection accuracy', category: 'forecasting',
    description: "Computes hourly-projection accuracy stats once daily (despite the name -- its cron runs once a day, after the prior day's pulls land, not hourly).",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'di-calibration-run.yml', label: 'DI calibration (weekly + monthly)', category: 'forecasting',
    description: 'Automated DI (Digital Intelligence) calibration run, on the owner-defined weekly/monthly schedule.',
    cronTickMinutes: 10080, defaultCadenceMinutes: 10080 }),
  S({ workflowFile: 'security-rules-run.yml', label: 'Security rules engine', category: 'forecasting',
    description: 'Evaluates every active loss-prevention security rule against a rolling audit-rows window.',
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'data-completeness-check.yml', label: 'Data completeness check', category: 'forecasting',
    description: "Compares which (store, day) rows SHOULD exist for each stream against what's actually there -- catches a silent upstream gap a clean pull run can't see on its own.",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'measure-retail-impact.yml', label: 'Retail-event impact measurement (monthly)', category: 'forecasting',
    description: "Measures each retail calendar event's real sales lift vs a same-DOW baseline.", cronTickMinutes: 43200, defaultCadenceMinutes: 43200 }),
  S({ workflowFile: 'measure-weather-impact.yml', label: 'Weather-event impact measurement (monthly)', category: 'forecasting',
    description: "Measures weather events' real sales lift the same way the retail-event job does.", cronTickMinutes: 43200, defaultCadenceMinutes: 43200 }),
  S({ workflowFile: 'qsrsoft-kb-analyze.yml', label: 'QSRSoft KB analyzer (weekly)', category: 'forecasting',
    description: "Distills the pulled QSRSoft Help Center corpus into SAGE's structured knowledge base.", cronTickMinutes: 10080, defaultCadenceMinutes: 10080 }),

  // ── Scheduled notifications (self-gated internally -- cadence control not meaningful here) ──
  S({ workflowFile: 'eom-digest-send.yml', label: 'EOM digest send', category: 'notifications',
    description: "Sends the EOM count-window digest at an owner-configured hour (org_config) -- this workflow's own cron just ticks hourly so the script can check whether it's that hour.",
    cronTickMinutes: 60, defaultCadenceMinutes: 60, selfGated: true }),
  S({ workflowFile: 'weekly-cycle-digest-send.yml', label: 'Weekly cycle digest send', category: 'notifications',
    description: 'Sends the weekly cycle digest at an owner-configured hour (org_config).',
    cronTickMinutes: 60, defaultCadenceMinutes: 60, selfGated: true }),
  S({ workflowFile: 'spot-check-ruler-digest.yml', label: 'Spot-check ruler digest', category: 'notifications',
    description: 'Sends the spot-check ruler digest on an owner-configured day/hour (org_config).',
    cronTickMinutes: 60, defaultCadenceMinutes: 60, selfGated: true }),
  S({ workflowFile: 'sage-run.yml', label: 'SAGE scheduled prompts', category: 'notifications',
    description: 'Runs every enabled saved SAGE prompt whose own schedule matches the current hour.',
    cronTickMinutes: 60, defaultCadenceMinutes: 60, selfGated: true }),
  S({ workflowFile: 'time-off-escalate.yml', label: 'Time Off escalation timers', category: 'notifications',
    description: "Moves a Time Off request to its next approver once the current approver's escalate-after-hours window runs out -- each step's own window (set in Time Off > Admin > Routing) decides what's due, so only pause applies here.",
    cronTickMinutes: 60, defaultCadenceMinutes: 60, selfGated: true }),
  S({ workflowFile: 'time-off-holiday-reminders.yml', label: 'Time Off holiday reminders', category: 'notifications',
    description: "Reminds anyone with an unused holiday day (Memorial Day/Thanksgiving/Christmas, GM/Area Supervisor tier) to use it before the month ends -- the engine itself no-ops outside May/November/December, so only pause/cadence (not an hour-of-day gate) applies here.",
    cronTickMinutes: 10080, defaultCadenceMinutes: 10080, selfGated: false }),
  // Time Off communication console (2026-12-22). Both scripts decide for themselves what is due (the reminder rule in
  // src/engine/time-off-comms.js; the summary's 8am-Chicago + once-a-day guard), so only pause applies here.
  S({ workflowFile: 'time-off-invite-reminders.yml', label: 'Time Off invite reminders', category: 'notifications',
    description: "Sends a fresh sign-in link to anyone invited who hasn't signed in, on the days picked in Time Off > Communications > Settings (default 4 days before the link expires, 2 days before, last day). Three runs during the day so a big wave stays under the sign-in email limit.",
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440, selfGated: true }),
  S({ workflowFile: 'time-off-comm-summary.yml', label: 'Time Off email summary', category: 'notifications',
    description: 'The 8am Central email to the admins picked in Time Off > Communications > Settings: what went out, what was delivered, what failed and why.',
    cronTickMinutes: 1440, defaultCadenceMinutes: 1440, selfGated: true }),
  // Weekly coverage digest (2026-12-22): the script keeps only the Monday 8am-Chicago run and never mails anyone twice in
  // 6 days, so only pause applies here.
  S({ workflowFile: 'time-off-coverage-digest.yml', label: 'Time Off weekly coverage digest', category: 'notifications',
    description: "Monday 8am Central: each GM's requests waiting on them, who is off this week and next, overlaps and low balances; one roll-up over all their stores for Area Supervisors, OMs, DOs and VPs. Each person can turn it off in their Time Off notification settings.",
    cronTickMinutes: 10080, defaultCadenceMinutes: 10080, selfGated: true }),

  // ── External content ───────────────────────────────────────────────────────
  S({ workflowFile: 'news-rss-pull.yml', label: 'Local news RSS sync', category: 'content',
    description: 'Pulls the confirmed local-news RSS feeds for the Morning Brief / news context.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
  S({ workflowFile: 'youtube-pull.yml', label: 'YouTube local mentions', category: 'content',
    description: 'Searches YouTube for videos mentioning the district\'s towns.', cronTickMinutes: 1440, defaultCadenceMinutes: 1440 }),
]);

// The QSRSoft credential-login pulls, paused 2026-11-16 for the Operator Security Notice
// (CLAUDE.md) and RETIRED 2026-12-17: their workflow files no longer exist under
// .github/workflows/ -- they were moved to archive/qsrsoft-login-pulls/workflows/ (restore manual:
// archive/qsrsoft-login-pulls/README.md). This list is display-only history: the Data Pull Schedule
// panel shows it as locked "retired" chips with no controls, so the panel's scope still reads as
// "everything" and nobody wonders where the QSRSoft pulls went. Nothing here is ever dispatched.
// (Export name kept from when these were merely paused.)
export const COMPLIANCE_PAUSED_WORKFLOWS = Object.freeze([
  'qsrsoft-backfill.yml', 'qsrsoft-cash-anomaly-check.yml', 'qsrsoft-dar-pull.yml',
  'qsrsoft-digital-app-pull.yml', 'qsrsoft-ebos-pull.yml', 'qsrsoft-employee-roster-pull.yml',
  'qsrsoft-forms-completion-pull.yml', 'qsrsoft-forms-reviews-pull.yml',
  'qsrsoft-inventory-summary-pull.yml', 'qsrsoft-kb-pull.yml', 'qsrsoft-live-pulse.yml',
  'qsrsoft-mcdelivery-pull.yml', 'qsrsoft-menu-item-activity-pull.yml',
  'qsrsoft-menu-item-recipe-pull.yml', 'qsrsoft-menu-items-pull.yml',
  'qsrsoft-menu-price-comparison-pull.yml', 'qsrsoft-onhand-pull.yml', 'qsrsoft-ops-pull.yml',
  'qsrsoft-pay-history-pull.yml', 'qsrsoft-pmix-pull.yml', 'qsrsoft-product-outage-pull.yml',
  'qsrsoft-pull.yml', 'qsrsoft-punch-times-pull.yml', 'qsrsoft-register-audit-pull.yml',
  'qsrsoft-roster-stats-pull.yml', 'qsrsoft-sales-quarter-hour-pull.yml',
  'qsrsoft-security-events-pull.yml', 'qsrsoft-shift-manager-pull.yml',
  'qsrsoft-store-controls-pull.yml', 'qsrsoft-store-settings-pull.yml',
  'qsrsoft-turnover-pull.yml', 'qsrsoft-variance-pull.yml',
]);

export function cadenceLabel(minutes) {
  if (minutes == null) return '—';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return minutes % 60 === 0 ? `${minutes / 60}h` : `${(minutes / 60).toFixed(1)}h`;
  if (minutes < 10080) return minutes % 1440 === 0 ? `${minutes / 1440}d` : `${(minutes / 1440).toFixed(1)}d`;
  if (minutes < 43200) return `${Math.round(minutes / 10080)}wk`;
  return `${Math.round(minutes / 43200)}mo`;
}

// Cadence options a stream may be set to, constrained to >= its own cronTickMinutes floor (can
// never go faster than the workflow's own cron literally fires -- that requires a code deploy)
// and including the floor itself plus every standard option slower than it.
const ALL_OPTIONS_MINUTES = [15, 30, 60, 120, 240, 360, 720, 1440, 10080, 43200];
export function cadenceOptionsFor(stream) {
  const floor = stream.cronTickMinutes;
  const opts = ALL_OPTIONS_MINUTES.filter(m => m >= floor);
  if (!opts.includes(floor)) opts.unshift(floor);
  return opts.sort((a, b) => a - b);
}
