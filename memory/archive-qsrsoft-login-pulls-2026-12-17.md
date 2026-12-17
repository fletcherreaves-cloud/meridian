---
name: archive-qsrsoft-login-pulls-2026-12-17
description: "Knowledge record for the 39 QSRSoft credential-login workflows and 38 scripts archived 2026-12-17: what each pulled, how it authenticated, where it wrote, what replaces it, the traps already paid for, and how to restore"
metadata:
  node_type: memory
  type: archive
---

# QSRSoft login pulls: archived 2026-12-17

The code is in `archive/qsrsoft-login-pulls/`. Its `README.md` is the restore manual (exact commands,
secrets, registry lines, the PR #2551 undo). **This file is the knowledge record**: what each data set
was, how it was fetched, what went wrong on the way, and what covers it today. The owner's instruction
(2026-12-17): *"we need to save the pull scripts somewhere in case we ever need them. No need to
reinvent the wheel there. Also carefully document the work we put into those so if we revisit we are
not starting from scratch. It was a lot of work over months."* Read this before writing any new QSRSoft
fetch; most of it is paid-for knowledge.

## 1. What happened and why

- QSRSoft's Operator Security Notice (2026-11-16) says credential-login automation breaks the
  Subscriber Agreement. Full analysis, the MCP server's measured behavior, the emailed-versus-MCP gap
  analysis, and a draft reply: `finding-qsrsoft-security-notice-2026-11-16.md`.
- 2026-11-16: schedules paused (YAML `schedule:` commented out; two `pg_cron` heartbeats that kept
  dispatching DAR and Ops every 15 minutes were unscheduled by hand). Details in that finding's
  "the pause was incomplete" section. `finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md`
  records how the watchdog also undid the pause until `paused:true` was added to `STREAMS`.
- 2026-12-17: retired. PR #2551 (v6.218) closed the in-app triggers. This work (v6.220) archived the code.
  All 39 workflows were disabled through the GitHub API the same day.
- Last `main` commit with every schedule live: `7cdf1e9c0f9b12823df5cf152c3a4d6b13b007a0`
  (2026-11-16, before the pause merge). Last `main` commit with every workflow, script and in-app
  trigger intact: `0185282e3ebb9bdfa36020e9e5f8deac0c1bf301` (v6.219, before PR #2551).
- The three GitHub secrets the owner named (`QSRSOFT_USERNAME`, `QSRSOFT_PASSWORD`, `QSRSOFT_TOKEN`)
  were not touched by this change; the owner and the coordinator handle them. **Other QSRSoft secrets
  the archived workflows also read, and that are not in his list:** `QSRSOFT_COGNITO_TOKEN`,
  `QSRSOFT_EBOS_TOKEN`, `QSRSOFT_FORMS_TOKEN`. They are unused now and worth deleting with the rest.
- What was deliberately kept running: the MCP pull (`qsrsoft-mcp-pull`), the emailed-report parser
  (`qsrsoft-email-parse`), the KB analyzer (`qsrsoft-kb-analyze`, reads a table), LifeLenz.

Everything still in the repo that mentions these scripts is either a comment, a test of the live
fallbacks, or a historical memory file. The tables are untouched.

## 2. Mechanics every pull shared (read once, applies to all)

**Two auth ladders, not one.**
1. *Reporting ladder* (`api.reports.myqsrsoft.com`, `forms.home.myqsrsoft.com`,
   `api.security.myqsrsoft.com`): header `X-Auth-Token: <Cognito ID token>`. The token is a JWT with
   about a one-hour life. `QSRSOFT_TOKEN` and `QSRSOFT_COGNITO_TOKEN` are the same credential, so a
   stored value is stale about 23 hours a day by construction, no matter how often it is rotated
   (issue #312, 2026-08-15). The fix was `scripts/lib/qsrsoft-auth.mjs`'s `getFreshToken()`: mint in
   process with Cognito `USER_PASSWORD_AUTH` (no SRP, no client secret; probe run 31906427264 settled
   both), cache for the process only, never to disk, decode `exp` and re-mint near expiry, and offer
   `forceRemint` for one retry on a 401. Backfills run longer than the token (a 27-month Ops backfill is
   about 1.5 hours), so every loop resolves a token per date, not once at the top. Migration #82
   (2026-08-24) moved 19 scripts to it. Details: `project-qsrsoft-cognito-auth-312.md`, `dispatch-82.md`.
2. *eBOS ladder* (`prod.ebos.qsrsoft.com`, `prod-green.ebos.qsrsoft.com`): `X-Auth-Token` is an HS256
   eBOS token obtained by exchanging the Cognito ID token at `api.sso.myqsrsoft.com/token/ebosByOrg`,
   plus an `X-Current-Nsn` header. `scripts/lib/ebos-auth.mjs`'s `resolveEbosToken()` is the shared
   ladder: fresh SSO exchange, then the static `QSRSOFT_EBOS_TOKEN` (verified by a real probe before it
   is trusted, issues #1554/#1555, because an unverified static token silently skipped the browser
   fallback), then a Playwright login. Using the reporting ladder against an eBOS host fails in a way that
   looks like a permission error. Note `qsrsoft-inventory-history-pull.mjs` read the dead secret only
   through this lib, which is why a plain grep for `process.env.QSRSOFT_TOKEN` undercounted.

**Playwright fallback and the in-browser fetch rule.** `api.reports.myqsrsoft.com`'s DAR endpoint
returns 401 for a server-side fetch with only a token; it needs a browser session. The proven pattern:
launch Chromium, log in at `v3.myqsrsoft.com`, open the report page so the SPA mints its own token,
capture `X-Auth-Token` from the page's request headers, then call the API from the page with
`page.evaluate()` and an explicit `X-Auth-Token` header (no `credentials: 'include'`). **One
`page.evaluate()` per date.** One evaluate with an internal date loop hangs with no output
(`project-qsrsoft-daily-activity.md`). Register audit also needs a real browser token (a minted one
gets 401 on that endpoint by design). Security events is the opposite and is the proof the browser was
never magic: the in-browser fetch is the call that fails there (CORS preflight 403), a plain Node
`fetch` with `Origin` and `Referer` set works (`dispatch-83.md`; the earlier "TLS fingerprint" theory in
`finding-api-security-transport-fingerprint-2026-08-23.md` is overturned by its own banner).

**Request shape.** Most reporting endpoints take `nsn=<comma list of unpadded store numbers>`,
`orgId`, `enterpriseName=McDonalds`, `startDate`, `endDate`, `weekStart=3`, a `selectCols` allow-list,
and grain switches `nsd` and `dsd` (`d` = detail rows, `s` = summary). Gotchas that cost real time: an
unrecognized `selectCols` name is silently dropped with no error, so a missing field looks like a field
nobody requested; `segmentBy` has a strict enum (`summary, daypart, peaks, timeSlice, qtr, hour`) and a
wrong guess is an HTTP 400 that names the enum; some endpoints take all 27 stores in one call (DAR,
Ops, pmix) and some are one store per call (punch times, pay history, eBOS, store controls).

**Writes.** Every pull upserts through the Supabase service role (`safeCreateClient`, which never
throws on a leaked dummy env var), on the table's real key, so re-pulling a window is idempotent and a
rolling re-pull corrects late changes. `tenant_id` comes from the `set_tenant_id()` trigger, never
from the script. Tables are RLS-scoped by `accessible_locs`. `scripts/lib/pull-outcome.mjs`'s
`makeOutcomeTracker` and `scripts/_pipeline-contract.mjs` (partition-coverage and freshness checks)
are shared and stayed live.

**Windows and backfill.** Every script takes `*_DAYS_BACK` (first-run depth), `*_DAYS_RECENT` (rolling
re-pull) and `*_START_DATE` / `*_END_DATE` (explicit backfill). eBOS originally lacked the explicit
override (added for the backfill driver). `scripts/qsrsoft-backfill-driver.mjs` walked DAR, Ops and eBOS
backward in about 90-day chunks as subprocesses, with a cursor in `qsrsoft_backfill_cursor`
(`project-qsrsoft-7year-backfill.md`). **Retention is not seven years** (`finding-qsrsoft-retention-2026-10-17.md`):
DAR and Ops returned real rows for 2019-09 and confirmed-empty for 2018-02, so the floor is somewhere in
that gap; eBOS emptiness before a store's `ebos_activation_date` (`GET /api/controls/{nsn}/ebos_active_date`,
store 3708 was 2019-08-08) says nothing about retention. Security events retain only about 92 days
(`finding-qsrsoft-security-events-92day-retention-2026-11-09.md`). A table's `min(dt)` is when the pull
first ran, never a floor.

**Business day and keys.** The business day is 4 am to 4 am. DAR `hour_slot` runs 05:00 to 28:00
(`dar-vs-ops-reconciliation.md`); Ops `compType:'calendar'` is also 4 am aligned
(`finding-comptype-calendar-labor-summary-2026-08-27.md`). A complete DAR day has 24 slots, but an
in-progress day is zero-filled, so `count==24` does not prove completeness. `loc` is a zero-padded
seven-character store number in tables (`0003708`) and unpadded in UI code (`unpadLoc` in
`src/constants.js`). There are 27 stores in Meridian and 29 in the QSRSoft org
(`qsrsoft-report-catalog.md`, "29 locations").

**PII.** Never request or store `ssn`. `employeeRoster` and the punch endpoint expose far more than
Meridian may keep; the roster, punch-times and pay-history scripts run `assertNoDeniedSelectCols()` at
import time and request an allow-list. Names and badge ids from register audit and security events are
tokenized through `src/engine/identity-vault.js` before the write. See the PII bullets in CLAUDE.md.

## 3. What covers each stream now

Readers in the app were already wired to fallback chains during the 2026-11-16 to 2026-12-16 pause, and
none of that was changed. Replacement legend: **MCP** = `qsrsoft-mcp-pull` (only Time Slice Summary and
Service Time Statistics are exposed, into `qsr_mcp_time_slice_summary` / `qsr_mcp_service_time_stats`;
additive, most panels do not read them yet). **Email** = a Scheduled Report parsed by
`qsrsoft-email-parse` (Sales Ledger, Cash Sheet, Daily Glimpse, Labor Analysis, Labor Exceptions; the
catalog is exactly seven reports, `finding-qsrsoft-security-notice-2026-11-16.md`). **Manual** = the
owner's uploads and the watched-folder handlers in `qsrsoft-email-parse.mjs` `HANDLERS` (`ops_report`,
`dar-manual`, `pmix-manual`, `register-audit`, `onhand`, `variance`, `fob-contributors`,
`purchase-ledger`). **LifeLenz** = the LifeLenz pulls (`lifelenz_dar` hourly DAR, schedule, roster).

| Archived data set | Table(s), key | Replaced by today |
|---|---|---|
| DAR hourly | `qsr_daily_activity` (loc, dt, hour_slot), `qsr_daily_activity_rollup` (loc, dt) | LifeLenz DAR plus Manual DAR upload (`dar_rows`) through `withDarAutoFallback`; MCP for some speed fields. QSRSoft's own plan fields have no substitute. |
| FOB / P&L | `qsr_fob` (loc, date) | Manual FOB Excel and the `fob-contributors` handler. No automated source. |
| Ops cash / labor / service / sales mix / peaks | `qsr_cash_sheet`, `qsr_labor_summary`, `qsr_service_stats`, `qsr_sales_mix`, `qsr_peaks_sales` | Email (Cash Sheet, Daily Glimpse, Sales Ledger, Labor Analysis/Exceptions), `ops_report` email handler into `ops_rows`/`ctrl_rows`/`ops_sales_daily`, MCP for service time. Cash over/short is settled-first from the Operations Report (CLAUDE.md, 2026-12-15 ruling). Peaks sales: nothing. |
| eBOS purchases | `qsr_ebos_daily`, `qsr_ebos_line_items` | `purchase-ledger` manual handler into `fob_rows`. No automated source. |
| Product mix | `qsr_product_mix` | Manual (`pmix-manual`). Nothing automated. |
| On-hand and variance family | `qsr_onhand`, `qsr_onhand_item_history`, `inv_count_sessions`, `eom_count_*`, `qsr_variance_stat`, `qsr_waste`, `qsr_transfers`, `qsr_raw_item_info`, `qsr_raw_item_detail` | `onhand` / `variance` watched-folder handlers (qsr_onhand, qsr_variance_stat; session and history derivation now live in `scripts/lib/eom-count-shared.mjs`). Waste, transfers, raw item info/detail: nothing. |
| Inventory summary | `qsr_inventory_summary` (loc, period, wrin) | Manual "Inventory Summary and Usage.xlsx". |
| Register audit | `audit_rows` (loc, date, emp, register_type) | Manual / `register-audit` handler. |
| Security events | `qsr_security_events` | Nothing. Security panel works from existing rows and `audit_rows`. |
| Punch times | `qsr_punch_times` | Nothing from QSRSoft; LifeLenz attendance and schedule cover labor discipline. |
| Pay history | `qsr_employee_pay_period_history` | Nothing new; LifeLenz roster pay rates remain the crew ground truth (`finding-crew-pay-rate-ground-truth-lifelenz-roster-2026-11-05.md`). |
| Employee roster, tenure, geid link, pay-rate change log | `roster_role_counts`, `qsr_employee_tenure`, `qsr_geid_link`, `employee_pay_rate_changes` | LifeLenz roster (`lifelenz_employee_roster`, `lifelenz_employee_contact`); the pay-rate diff keeps running inside `lifelenz-pull.mjs`. geid matching stops growing. |
| Roster stats, turnover, digital app, McDelivery, shift manager | `roster_statistics`, `turnover_monthly`, `digital_app_monthly`, `mcdelivery_monthly`, `shift_manager_monthly` (all keyed loc + period_month) | Manual performance-review report uploads (same parsers: `src/engine/people-reports.js`). Digital app and delivery are largely redundant with emailed channel mix (`audit-emailed-stream-redundancy-2026-08-27.md`). |
| Quarter-hour sales | `qsr_sales_quarter_hour` (loc, dt, qtr_slot) | Nothing. Record Hour freezes at its last pull. |
| Forms | `qsr_forms_completion`, `qsr_forms_reviews`; static `public/forms/*.json` | Nothing. Captured templates stay; no new forms. |
| Menu family | `qsr_menu_items`, `qsr_menu_item_activity`, `qsr_menu_item_recipe`, `qsr_menu_price_comparison`, `qsr_product_outage` | Nothing. Pricing Engine keeps its last data. |
| Store config | `qsr_store_controls`, `qsr_store_settings` (key loc) | Nothing. |
| QSRSoft Help Center | `qsrsoft_kb` (key id) | Nothing; the weekly analyzer and SAGE's `search_qsr_kb` keep using the last pull. |
| Probes, explore, backfill driver | none | n/a |

## 4. Per-data-set record

Format: **script / workflow** — endpoint and request shape — auth — table and key — schedule — notes and
where the evidence is — who reads it. Source for most of this is each script's own header comment (kept
in the archive), `git log --follow` on the file, and the memory files named. Reader lists are the main
loaders in `src/lib/supabase.js` plus the panels they feed; grep the table name for the full list.

### Sales and service

**Daily Activity Report (DAR).** `qsrsoft-dar-pull.mjs` / `qsrsoft-dar-pull.yml`, 18 commits since
2026-07-08. `GET api.reports.myqsrsoft.com/v1/reports/shift/daily-activity-raw`, one call per day for all
27 stores, hourly rows (about 675 per day). Auth: `getFreshToken()` resolved per date, Playwright
fallback with in-page fetch. Writes `qsr_daily_activity` (PK loc, dt, hour_slot; LY columns prefixed
`ly_`, dotted `ly.*` fields mapped) and refreshes `qsr_daily_activity_rollup` (PK loc, dt, with
`refreshed_at`) from the same batch because the client used to page about 40,000 rows on every login.
Ran daily at 08:00 and 10:00 UTC plus every 15 minutes through the business day; backfill via
`QSRSOFT_DAR_START_DATE/END_DATE` and `QSRSOFT_DAR_FORCE_FULL`. Schema/field map:
`project-qsrsoft-dar-columns.md`, `project-qsrsoft-daily-activity.md`. Traps: the in-browser fetch rule
above; `dar-vs-ops-reconciliation.md` (deltas about 0.01% on complete days); incomplete-day and
in-progress-day behavior; LY holiday mismatch (`finding-dar-ly-holiday-mismatch-2026-09-11.md`);
`qsr_daily_activity` and the cash sheet froze at 2026-11-17 (CLAUDE.md standing fact: a blank tile after
that date is a wiring gap, never "the stream is down"). Readers: Net Sales, Guest Count, leaderboards,
Live Ops, Movers, Signals, forecasts, SAGE `query_daily_activity` (via `loadQsrActSummary`,
`loadDailyActivity*`, all behind `withDarAutoFallback`). The workflow also fed external heartbeat
`pg_cron` jobs (`schema-external-heartbeat-pgcron-2026-11-11.sql`).

**Operations Report.** `qsrsoft-ops-pull.mjs` / `qsrsoft-ops-pull.yml` (also run by
`qsrsoft-cash-anomaly-check.yml` and `qsrsoft-live-pulse.yml`), 18 commits since 2026-07-30. One
config-driven pull over six endpoints, all `api.reports.myqsrsoft.com`, each one row per store per day
with `ly_` and `ybl_` twins: `/reporting/v2/cash/cash-sheet-extract` (T-Reds, discounts, meals, refunds,
drawer; `qsr_cash_sheet`), `/reporting/v2/labor/labor-summary` plus `labor-detail` (OT, crew labor, needed
hours; `qsr_labor_summary`, `compType:'calendar'`), `/data_layer/v1/service/statistics` (CTP, OEPE, DT,
MFY, KVS, R2P, beverage; `qsr_service_stats`), `/reporting/v2/cash/cash-sheet` (channel sales mix with
`yblCompType`; `qsr_sales_mix`), `/reporting/v2/sales/qtr-hr-sales` with `segmentBy:'peaks'` (3 Peaks
daypart sales; `qsr_peaks_sales`). Values live in a `metrics` JSONB (snake_cased, so new `selectCols`
need no migration); labor-detail merges into the labor row. Auth per (endpoint, date) via
`getFreshToken()` with a forced re-mint on `AUTH_FAILED`, Playwright fallback capturing the token from
the Operations Report page. Default windows widened to 14 recent days on 2026-09-01 after a late punch
correction on one store fell outside a 4-day window (`finding-labor-pull-window-widened-2026-09-01.md`).
A 27-month backfill at about 6.6 s per day was routine. The live-pulse and cash-anomaly workflows re-ran it
hourly for same-day capture and for unsettled cash anomalies (`finding-live-intraday-operations-report-data.md`
was cited in commits and never committed). The header cites `memory/reference-operations-report-apis.md`,
which does not exist in the repo; `qsrsoft-report-catalog.md` has the endpoint intel that survives.
Findings: `finding-comptype-calendar-labor-summary-2026-08-27.md`, `audit-emailed-stream-redundancy-2026-08-27.md`
(per-metric reconciliation against the emailed streams), `finding-ops-sales-daily-2026-12-15.md`,
`finding-trends-comps-ops-report-2026-12-16.md`. Frozen at 2026-11-17.

**Product Mix.** `qsrsoft-pmix-pull.mjs`. `GET /reporting/v2/product/product-mix-bundles` with
`catalogType=productMix`, `reportType=summary`, a nine-value `familyGroup`, and the `selectCols`
`soldQty, discQty, menuItemNumber, description, familyGroup, price, dollarsSold, promoQty, offerAmt,
unitFoodCost, unitPaperCost`. Grain: it tests `nsd=d&dsd=d` at the start of every run
(`probeDistrictMode()`): if the response carries a per-row store field it uses one request per day for
all stores, otherwise one request per store per day with `loc` stamped from the request, never trusted
from the response. Derived dollars are not stored (they equal price times quantity exactly). Table
`qsr_product_mix` (loc, date, item, price). Last data about 2026-11-15
(`finding-product-mix-stream-visibility-2026-12-13.md`). Readers: Product Mix panel, Pricing Engine,
Signals pmix item registry (`dispatch-169`), SAGE. Header cites `qsrsoft-report-catalog.md`'s "nsd/dsd
CONFIRMED" and the `gate-pmix-backfill.sql` gate.

**Quarter-hour sales.** `qsrsoft-sales-quarter-hour-pull.mjs`. Same endpoint as DAR with `segmentBy` and
`timeInterval` = `qtr` (`quarterHour` is rejected with HTTP 400, verified 2026-10-12). Table
`qsr_sales_quarter_hour` (loc, dt, qtr_slot). Built for Record Hour (`src/engine/record-hour.js`,
`finding-record-hour-quarter-hour-pull.md`). 4 commits.

**Digital App.** `qsrsoft-digital-app-pull.mjs`. `/reporting/v2/sales/qtr-hr-sales` with the mobile-app
report components; "Digital App" is composed by `parseDigitalAppApi()` (Mobile Order Ahead plus Scanned
Offers plus Loyalty plus delivery, reconciled exactly to the owner's export). Monthly per store;
`digital_app_monthly` (loc, period_month). Feeds the Performance Review Digital App metric.

**McDelivery 3PO.** `qsrsoft-mcdelivery-pull.mjs`. `GET /reports/mcd/sales/mcDeliveryReport` with a
vendor list (DoorDash, GrubHub, PostMates, UberEats) and time-slice parameters; response key is
top-level `resp`; times arrive as decimal minutes and are converted to seconds. `mcdelivery_monthly`.
Feeds the Delivery review metric; `plan-delivery-platform-reconciliation-2026-12-03.md`.

### Food cost, inventory and EOM

**FOB / P&L.** `qsrsoft-pull.mjs` / `qsrsoft-pull.yml`, the first pull ever written (2026-07-06), 14
commits. QSRSoft FOB report, one call per date, all stores, `selectCols` with exact field names (no
`c` prefix). Gap detection reads the latest date in the table and re-pulls a 30-day window because
inventory corrections change old days; default first run 900 days. `qsr_fob` (loc, date). Ran three times
a day. The EOM notifications wait for a fresh FOB snapshot before they fire (`isFobFresh` in
`scripts/lib/eom-count-shared.mjs`); `triggerFobPullIfPossible` in the archived on-hand script dispatched
this workflow. Readers: At-A-Glance FOB tile (dollar-weighted), EOM dashboard, trend reports, SAGE,
Smart Targets. `qsrsoft-explore.mjs` was the one-shot discovery tool that listed all FOB fields.

**eBOS purchases.** `qsrsoft-ebos-pull.mjs`, 30 commits, the most-changed script. Host
`prod.ebos.qsrsoft.com`, store purchase ledger, one unbounded call per store per window (keep windows
to about 90 days; the backfill driver chunks for that reason). Aggregates to daily totals (food, paper,
ops supplies, happy meal, other) in `qsr_ebos_daily` (loc, date), and since 2026-10-18 also keeps every
Purchase/Credit/Adjustment line in `qsr_ebos_line_items` via `scripts/lib/qsrsoft-ebos-line-items.mjs`.
Auth: `QSRSOFT_EBOS_TOKEN`, then SSO exchange from `getFreshToken()`, then a Playwright login that opens
the Ledger tab and fetches in-session. Stale-day clearing: `finding-ebos-stale-day-clear-2026-09-01.md`.
`finding-purchases-posted-endpoint-2026-08-27.md` records the posted-purchases endpoint.

**On-hand (EOM count progress).** `qsrsoft-onhand-pull.mjs`, 38 commits. `GET /api/inv/{nsn}/on_hand/rawitems?date=&type={F|C|P|N}&recipe=all&non_zero_on_hand=false&duplicate=false`,
pulled per inventory class. Tags each item's `last_counted` / `last_submitted`. Tables `qsr_onhand`
(loc, period, wrin), `qsr_onhand_item_history` (append-only, loc, count_date, wrin), `inv_count_sessions`
(loc, count_date, cls), `eom_count_status` (loc, period), `eom_count_progress_log`, and notification rows
in `eom_count_notifications` with email, SMS-gateway and web-push delivery. Cadence was twice an hour in a
self-gated count window (the last three days of the month plus a weekly-count-day mode with an
Organization Structure fallback). Everything the live EOM scripts need was extracted to
`scripts/lib/eom-count-shared.mjs`; the archived script keeps `main()`, `fetchOnHand`, `mapOnHandRow`,
the upserts and the run-mode logic. Findings: `finding-deactivated-items-onhand-staleness-2026-08-31.md`,
`finding-recount-window-onhand-overwrite-2026-09-08.md`, `finding-qsronhand-serial-tail-2026-12-09.md`,
`project-eom-scoreboard-notify.md`, `dispatch-210.md`, `dispatch-219.md`, `dispatch-228-resend-count-notification.md`.

**Variance and EOM diagnosis.** `qsrsoft-variance-pull.mjs`, 25 commits. Six eBOS endpoints:
`/api/inv/{nsn}/stat_variance/monthly/{YYYY-MM-01}`, `.../stat_variance/yields`, `.../raw_waste_promo`,
`.../transfers`, `.../raw_detail/{rawItemId}` and `.../raw_info/{rawItemId}` (the last two for the top 50
actionable WRINs; `raw_info` added in dispatch #184). Parsed with the same mappers the client uses
(`src/engine/eom-parsers.js`). Tables `qsr_variance_stat`, `qsr_waste`, `qsr_transfers`,
`qsr_raw_item_info`, `qsr_raw_item_detail`. Daily slot plus hourly during the count window. A
two-day outage here was an undefined identifier that no test caught, which is why `scripts-no-undef.test.js`
and `src-no-undef.test.js` exist (they still run). `finding-raw-item-detail-merge-2026-09-08.md`,
`finding-variance-recount-signal-2026-11-10.md`, `analysis-inventory-variance-baseline-2026-08-20.md`.

**Inventory summary / usage.** `qsrsoft-inventory-summary-pull.mjs`. `GET /api/inv/{nsn}/inv_summary/rawitems?start_date=&end_date=`
(window capped at 60 days, the KB's own limit); `usage_per_day` and `days_supply` are derived in the
script. `qsr_inventory_summary` (loc, period, wrin), `period` = the window end's month. Closed the gap in
`finding-inventory-summary-automation-2026-08-27.md` (the table existed for months with nothing writing
to it). `dispatch-inventory-summary-stream-freshness-2026-09-13.md`.

**Inventory history probe.** `qsrsoft-inventory-history-pull.mjs`: Step 0 only (issue #257), a
retention probe for physical-inventory count history with "who counted"; never became a real pull.
Probe results are in `finding-qsrsoft-retention-2026-10-17.md`.

**Menu catalog, activity, recipe, price book, outages.** All eBOS or reporting hosts, built 2026-08-28
to 2026-09-02 for the Pricing Engine. `qsrsoft-menu-items-pull.mjs`: `GET /api/inv/{nsn}/menuitems`
(about 5,466 rows for one store), weekly Sunday, `qsr_menu_items` (loc, store_menuitem_id); this existed to
resolve the id-enumeration gap (`finding-menu-item-id-enumeration-2026-08-28.md`).
`qsrsoft-menu-item-activity-pull.mjs`: `POST /api/inv/{nsn}/menu_item_activity2` per item per day, item
set = trailing-90-day active items from `qsr_product_mix` intersected with the catalog (about 330-390 per
store, `finding-menu-item-activity-subset-2026-08-28.md`), selection in `scripts/lib/menu-item-selection.mjs`,
`qsr_menu_item_activity` (loc, store_menuitem_id, date). `qsrsoft-menu-item-recipe-pull.mjs`:
`GET /api/inv/{nsn}/menuitems/{store_menuitem_id}` (recipe, history, cost breakdown),
`qsr_menu_item_recipe` (loc, store_menuitem_id), `finding-ebos-menu-item-activity-cost-endpoint-2026-09-01.md`.
`qsrsoft-menu-price-comparison-pull.mjs`: `GET /reports/mcd/product/menuPriceComparison`, list price
book (in-store, eat-in, take-out, 3PO delivery), a LIST not a sales feed, `qsr_menu_price_comparison`
(loc, dt, item); delivery-premium sanitation rules are in `qsrsoft-report-catalog.md`.
`qsrsoft-product-outage-pull.mjs`: `GET /reporting/v2/product/outages` with `reportType=allOutages`
(never `currentOutages`: it is only the still-open tail, about a 12x undercount), one request for the whole
range, `qsr_product_outage` (loc, dt, item, outage_ts). Readers: Pricing Engine and its recipe/BOM
views; `src/lib/supabase.js` loaders.

**Store controls and settings.** `qsrsoft-store-controls-pull.mjs`: `GET prod.ebos.qsrsoft.com/api/controls/{nsn}/storewide_controls`
(loss-prevention thresholds, discount percentages, tax tables, dayparts, user-defined metrics), stored as a
raw JSONB blob in `qsr_store_controls` (key loc), weekly, `project-qsrsoft-controls-endpoint.md`.
`qsrsoft-store-settings-pull.mjs`: `GET prod-green.ebos.qsrsoft.com/store_settings/{nsn}/settings?store_busn_dt=`
(a different host and no `/api/` prefix; a Playwright-minted eBOS token works there), `qsr_store_settings`
(key loc), weekly, `project-qsrsoft-store-settings-endpoint.md`; reader `src/engine/store-settings.js`.

### Controls and loss prevention

**Register audit.** `qsrsoft-register-audit-pull.mjs`, 20 commits. Current endpoint (since 2026-11-14,
issue #1314): `GET /data_layer/v1/cash/register-audit-by-employee`, `registerType` called once each for
`cashier`, `manager` and `preparer` and concatenated (the API never says which type a row is), chunked in
21-day windows; the previous endpoint was explicitly denied (403 "explicit deny") from 2026-09-21 and the
pull was silently failing for two months (`finding-register-audit-pull-403-explicit-deny-2026-11-11.md`,
`finding-register-audit-pull-endpoint-migration-2026-11-14.md`). `audit_rows` PK (loc, date, emp,
register_type) after the grain change in `dispatch-59.md`. Needs a real browser-session token (see
section 2). Traps: loc padding (`finding-register-audit-loc-padding-2026-11-15.md`), duplicate preparer
rows (`finding-register-audit-preparer-duplicate-2026-11-14.md`), target flags. Names tokenized by the
identity vault. Reader: Security panel, security rules, `src/utils/register-audit.js`.

**Security events.** `qsrsoft-security-events-pull.mjs`, 21 commits. `POST api.security.myqsrsoft.com/security/event_details/v1/`,
one request per store, date and event token (27 stores times 8 tokens, 216 requests per day); empty
`registers` / `cashiers` arrays mean all (settled by `qsrsoft-event-details-probe.mjs`, dispatch #58).
Plain Node fetch with `Origin` and `Referer`; the in-browser version was CORS-blocked. Retention about 92
days. `qsr_security_events` (tenant_id, loc, event_token, event_dt, event_tm, order_key, NULLS NOT DISTINCT,
`schema-qsr-security-events-upsert-fix.sql`). New tokens discovered by
`qsrsoft-security-events-new-fields-probe-2026-11-08.mjs` (General Drawer Open;
`finding-qsrsoft-security-events-drawer-open-2026-11-10.md`). Findings:
`finding-cash003-security-events-restructure-2026-11-11.md`, `finding-security-events-reQuery-deny-2026-11-14.md`,
`design-security-events-risk-rules-2026-11-09.md`, `dispatch-81.md`, `dispatch-83.md`, `dispatch-91.md`,
`dispatch-95.md`. `probe-security-token-identity.mjs` was the one-variable probe that separated "token"
from "network" for the 403s.

**Probes kept for their findings:** `probe-crew-review-confidential-access.mjs`
(Crew Review's content is 403 "confidential" even with a browser session;
`finding-qsrsoft-review-forms-schedules-endpoint-2026-10-08.md`), `qsrsoft-store-transition-probe.mjs`
(whether a retired store number such as 2979 still has data; `finding-qsrsoft-retention-2026-10-17.md`),
`qsrsoft-event-details-probe.mjs`.

### People

**Punch times.** `qsrsoft-punch-times-pull.mjs`. `GET /reporting/v2/people/time-punches-matched`, one
store per call, 14-day chunks, 150 ms spacing. The capture that found it contained full SSNs and names;
the allow-list never requests them and the capture was never recorded. `qsr_punch_times` (tenant_id, loc,
geid, punch_type, start_date_time). The business-day boundary of this endpoint was never confirmed; the
table is designed around that (`finding-qsrsoft-time-punches-endpoint-2026-08-21.md`, `dispatch-124.md`).
Reader: `src/engine/schedule-discipline.js`, SAGE `query_staffing_presence`, LifeLenz punch-edit audit.

**Employee pay history.** `qsrsoft-pay-history-pull.mjs`. `GET /data_layer/v1/people/employee-pay-details`
(one store per call; a single call accepts a multi-year range, one store 2018 to 2026 returned 7,377 rows).
`qsr_employee_pay_period_history` (tenant_id, loc, geid, pay_type, period_start, job_title_code; PK widened
2026-11-14). `finding-qsr-employee-pay-history-2026-11-05.md`, `finding-pay-history-pk-widen-2026-11-14.md`.

**Employee roster, tenure, geid link.** `qsrsoft-employee-roster-pull.mjs`, 14 commits.
`GET /reporting/v2/people/employee-roster` with `employmentStatus=all` (it was `active`, which meant
terminated staff could never land and ghost-employee detection never fired; fixed 2026-10-13). Allow-listed
`selectCols`. Writes `roster_role_counts` (loc, period_month), `qsr_employee_tenure` (tenant_id, loc, geid;
name, both start dates, job title, status, pay rate), `qsr_geid_link` (tenant_id, profile_id, the Time Off
bridge) and `employee_pay_rate_changes` (the diff runs before the overwrite;
`computePayRateChanges` now lives in `scripts/lib/pay-rate-changes.mjs` and `lifelenz-pull.mjs` reuses it).
`dispatch-57.md`, `project-pull-completeness-263-265.md`, `finding-lifelenz-qsrsoft-roster-field-mapping-2026-10-12.md`,
`plan-payroll-hours-trailing-average-2026-12-14.md`.

**Roster statistics, turnover, shift manager.** `qsrsoft-roster-stats-pull.mjs`
(`/reporting/v2/people/roster-statistics`, `roster_statistics`), `qsrsoft-turnover-pull.mjs`
(`/reporting/v2/people/turnover-report`, `dsd=m&jtcType=Crew`, `turnover_monthly`),
`qsrsoft-shift-manager-pull.mjs` (`/reports/mcd/shift/shiftManagerSummary`, 12 daypart time slices,
aggregates per manager, `shift_manager_monthly`, `reference-shift-manager-summary.md`; the aggregate
weighting is tested in `dispatch-shift-manager-aggregate-weight-isolation-2026-10-13.test.js`). All
monthly, all parsed by `src/engine/people-reports.js`, which the manual upload path shares.

### Forms and knowledge base

**Forms completion and reviews.** `qsrsoft-forms-completion-pull.mjs`:
`POST forms.home.myqsrsoft.com/api/forms/reports/completionDetail`, no `formIds` on purpose (a hardcoded
list silently misses new forms), `qsr_forms_completion` (tenant_id, loc, form_id, occurrence_key),
`project-forms-dashboard-slice3.md`, `finding-qsrsoft-forms-completion-endpoint-2026-08-21.md`.
`qsrsoft-forms-reviews-pull.mjs`: `GET .../api/forms/schedules/scheduled`, the only place the four
MCDOK People review forms appear (`endDate` is exclusive, which explained two earlier "quirks");
`qsr_forms_reviews` (tenant_id, loc, form_id, started_at).

**Printable forms library.** `qsrsoft-forms-pull.mjs`: on-demand capture of every published blank form
(`GET /api/forms`, `/api/forms/questions`) into static `public/forms/*.json`; those files stay in the
repo and keep the Printable Forms and Digital Checklists panels working. `project-forms-library-index.md`,
`project-printable-forms-expansion.md`, `project-digital-checklists.md`.

**Help Center.** `qsrsoft-kb-pull.mjs`: logs in with Playwright, lets the session SSO into
`qsrsoft.zendesk.com`, walks the Zendesk API from inside the browser, upserts `qsrsoft_kb` (key id).
Feeds SAGE's `search_qsr_kb` and the weekly analyzer; digest in `qsrsoft-kb-digest.md`.

## 5. Known open or unfinished items in the archived code

- `qsrsoft-inventory-history-pull.mjs` never got past the probe.
- `qsrsoft-punch-times-pull.mjs`: multi-day range behavior and business-day boundary are assumptions
  documented in its header.
- Several headers cite files that do not exist in the repo (for example
  `memory/reference-operations-report-apis.md`, `memory/finding-live-intraday-operations-report-data.md`);
  treat those as lost, use `qsrsoft-report-catalog.md`.
- The QSRSoft letter's "Native MCP Server" exposes two reports. Asking QSRSoft to add more (labor
  detail, FOB, eBOS, register audit) is the only sanctioned way to recover the streams listed as
  "Nothing" in section 3.

## 6. Doing this again

If the QSRSoft relationship ever allows it, start from `archive/qsrsoft-login-pulls/README.md`'s restore
steps, restore one pull, run it for one day through `workflow_dispatch`, read the log, and compare the
rows against the owner's own export before scheduling. Mind the standing rules in CLAUDE.md (watch it,
per-stream freshness, a Supabase table with tenant_id and RLS, a manual fallback, two-path auth) and the
rule that a pause is not complete until every dispatcher (cron, `pg_cron`, `workflow_run`, in-app
triggers, the Edge Function allowlist) has been checked.
