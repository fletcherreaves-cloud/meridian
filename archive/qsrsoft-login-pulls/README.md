# QSRSoft login pulls — archive and restore manual

Retired **2026-12-17** (owner decision, Fletcher Reaves). This folder holds every Meridian data pull
that logged in to QSRSoft with a username and password, plus the helpers, tests and workflows that
went with them. About five months of work (2026-07-06 to 2026-11-16) is in here. Nothing in this
folder runs: no workflow under `.github/workflows/` points at it, vitest ignores it (`**/archive/**`
in `vite.config.ts`), and the build does not touch it.

If you have never seen this code, read this file top to bottom, then
`memory/archive-qsrsoft-login-pulls-2026-12-17.md` (the per-dataset knowledge record: endpoints,
traps, measured findings, which panels read what). Do not start over. Almost every hard problem
(Cognito token lifetime, the in-browser fetch requirement, PII allow-lists, per-store versus
all-store endpoints, grain changes) is already solved in these files and written down.

## Why it was retired

On 2026-11-16 QSRSoft sent a formal Operator Security Notice. It says QSRSoft actively blocks
AI-bot and credential-login scraping under the Subscriber Agreement (Section 1 defines a "Service
User" as a person; Section 2.1 is internal-use-only; Schedule 1 forbids sharing credentials;
Sections 2.4 and 6.3 forbid automated extraction). Every script in this folder is exactly that
pattern: it mints a Cognito token from `QSRSOFT_USERNAME` / `QSRSOFT_PASSWORD` or drives a Playwright
login, then calls QSRSoft's report APIs with an `X-Auth-Token`.

- 2026-11-16: the owner kept every pull running at first ("I do not need to push this too hard and
  jeopardize losing access altogether") and added the sanctioned alternatives: emailed Scheduled
  Reports, and a real OAuth2 connection to QSRSoft's Native MCP Server (`scripts/qsrsoft-mcp-pull.mjs`).
  Later the same day he paused all schedules. The `schedule:` blocks were commented out, and two
  `pg_cron` heartbeats that were still dispatching the DAR and Operations Report pulls were
  unscheduled by hand.
- 2026-12-17: the owner chose to retire them. PR #2551 (v6.218) removed the in-app off-ramps (the
  `trigger-dar-sync` allowlist entries, the four Data Manager Sync buttons, the Forms "Request pull"
  button). All 39 workflows were disabled through the GitHub API. This archive PR (v6.220) moved the
  code here, removed the registry entries, and marked the streams retired in Stream Health.

Full letter analysis, the MCP server's measured mechanics, and the emailed-versus-MCP-versus-scraping
gap analysis: `memory/finding-qsrsoft-security-notice-2026-11-16.md`. Do not re-litigate the decision
from this folder; restoring it is a business decision about the QSRSoft relationship, not a coding task.

## What stayed live (not archived)

- `scripts/qsrsoft-mcp-pull.mjs`, `scripts/lib/qsrsoft-mcp-auth.mjs`, `scripts/lib/qsrsoft-mcp-client.mjs`,
  `.github/workflows/qsrsoft-mcp-pull.yml`, table `qsr_mcp_token_cache`. The allowed OAuth2 path.
- `scripts/qsrsoft-email-parse.mjs` and its workflow (emailed Scheduled Reports plus the
  watched-folder manual-upload handlers). No login.
- `scripts/qsrsoft-kb-analyze.mjs` and its workflow (reads the `qsrsoft_kb` table; no login).
- `scripts/qsrsoft-ops-gap-report.mjs`, `scripts/measure-menu-item-activity-subset.mjs` (read Supabase
  only), `scripts/qsrsoft-field-scraper.mjs` (interactive: a human logs in and clicks; no stored
  credentials), `scripts/_pipeline-contract.mjs`, `scripts/lib/pull-outcome.mjs`,
  `scripts/lib/count-window.mjs`, and the other shared libs.
- All LifeLenz pulls.
- Every Supabase table and every row in it. Nothing was dropped or altered. Readers in the app still
  use their existing fallback chains.

Two helper modules were carved out of archived scripts because live code imports them. Both are
verbatim extractions and the archived scripts import them back, so a restore is still a plain move:

| New live file | Extracted from | Used by (live) |
|---|---|---|
| `scripts/lib/eom-count-shared.mjs` | `qsrsoft-onhand-pull.mjs` (notification rows, FOB snapshot and target helpers, `STORE_NSNS`, count-session and item-history derivation, status rows) | `eom-digest-send.mjs`, `eom-notification-resend.mjs`, `spot-check-ruler-digest.mjs`, `weekly-cycle-digest-send.mjs`, `qsrsoft-email-parse.mjs` |
| `scripts/lib/pay-rate-changes.mjs` | `qsrsoft-employee-roster-pull.mjs` (`computePayRateChanges`) | `lifelenz-pull.mjs` |

## What is in here

Paths mirror the original layout, so restoring a file means moving it back to the same path with the
`archive/qsrsoft-login-pulls/` prefix removed.

- `workflows/` — 39 GitHub Actions workflows (the `.yml` files). Their `schedule:` blocks are
  commented out (paused 2026-11-16); the original cron lines are still there as comments. All 39
  were also disabled in the GitHub UI/API on 2026-12-17, so each must be re-enabled after a restore.
- `scripts/` — 38 `.mjs` files: 36 pull and probe scripts, the backfill driver, and one explore tool.
- `scripts/lib/` — `qsrsoft-auth.mjs` (mints the Cognito token), `ebos-auth.mjs` (eBOS token
  ladder), `qsrsoft-ebos-line-items.mjs`, `menu-item-selection.mjs`.
- `src/__tests__/` — 17 tests whose only subject is an archived script. They are excluded from
  vitest. Restoring the scripts means moving these back too.

## Index: script, workflow, table, original schedule

Schedules are the paused cron lines, in UTC. "On demand" means `workflow_dispatch` only.

| Script (`scripts/`) | Workflow | Writes | Original schedule |
|---|---|---|---|
| `qsrsoft-dar-pull.mjs` | `qsrsoft-dar-pull` | `qsr_daily_activity` (hourly), `qsr_daily_activity_rollup` | daily 08:00, 10:00, then every 15 min 12:00-23:59 and 00:00-03:59 |
| `qsrsoft-pull.mjs` | `qsrsoft-pull` (FOB) | `qsr_fob` | 11:00, 18:00, 22:00 daily |
| `qsrsoft-ebos-pull.mjs` | `qsrsoft-ebos-pull` | `qsr_ebos_daily`, `qsr_ebos_line_items` | 12:00 daily |
| `qsrsoft-ops-pull.mjs` | `qsrsoft-ops-pull`, also run by `qsrsoft-cash-anomaly-check` and `qsrsoft-live-pulse` | `qsr_cash_sheet`, `qsr_labor_summary`, `qsr_service_stats`, `qsr_sales_mix`, `qsr_peaks_sales` | 10:00 daily plus every 15 min 12:00-23:59 / 00:00-03:59 |
| `qsrsoft-pmix-pull.mjs` | `qsrsoft-pmix-pull` | `qsr_product_mix` | 10:00 and 19:00 daily |
| `qsrsoft-onhand-pull.mjs` | `qsrsoft-onhand-pull` | `qsr_onhand`, `qsr_onhand_item_history`, `inv_count_sessions`, `eom_count_status`, `eom_count_notifications`, `eom_count_progress_log` | :00 and :30 every hour (script self-gates by count window) |
| `qsrsoft-variance-pull.mjs` | `qsrsoft-variance-pull` | `qsr_variance_stat`, `qsr_waste`, `qsr_transfers`, `qsr_raw_item_info`, `qsr_raw_item_detail` | 10:30 daily plus :15 hourly (self-gated) |
| `qsrsoft-inventory-summary-pull.mjs` | `qsrsoft-inventory-summary-pull` | `qsr_inventory_summary` | 12:30 daily |
| `qsrsoft-inventory-history-pull.mjs` | `qsrsoft-inventory-history-pull` | none (retention probe only) | on demand |
| `qsrsoft-register-audit-pull.mjs` | `qsrsoft-register-audit-pull` | `audit_rows` | 10:00 daily |
| `qsrsoft-security-events-pull.mjs` | `qsrsoft-security-events-pull` | `qsr_security_events` | 11:00 daily |
| `qsrsoft-punch-times-pull.mjs` | `qsrsoft-punch-times-pull` | `qsr_punch_times` | 10:30 daily |
| `qsrsoft-pay-history-pull.mjs` | `qsrsoft-pay-history-pull` | `qsr_employee_pay_period_history` | 10:40 daily |
| `qsrsoft-employee-roster-pull.mjs` | `qsrsoft-employee-roster-pull` | `roster_role_counts`, `qsr_employee_tenure`, `qsr_geid_link`, `employee_pay_rate_changes` | 11:15 daily |
| `qsrsoft-roster-stats-pull.mjs` | `qsrsoft-roster-stats-pull` | `roster_statistics` | 11:00 daily |
| `qsrsoft-turnover-pull.mjs` | `qsrsoft-turnover-pull` | `turnover_monthly` | 11:30 daily |
| `qsrsoft-digital-app-pull.mjs` | `qsrsoft-digital-app-pull` | `digital_app_monthly` | 11:45 daily |
| `qsrsoft-mcdelivery-pull.mjs` | `qsrsoft-mcdelivery-pull` | `mcdelivery_monthly` | 12:00 daily |
| `qsrsoft-shift-manager-pull.mjs` | `qsrsoft-shift-manager-pull` | `shift_manager_monthly` | 12:15 daily |
| `qsrsoft-sales-quarter-hour-pull.mjs` | `qsrsoft-sales-quarter-hour-pull` | `qsr_sales_quarter_hour` | 10:00 and 19:00 daily |
| `qsrsoft-forms-completion-pull.mjs` | `qsrsoft-forms-completion-pull` | `qsr_forms_completion` | 10:00 and 19:00 daily |
| `qsrsoft-forms-reviews-pull.mjs` | `qsrsoft-forms-reviews-pull` | `qsr_forms_reviews` | 10:30, 19:30, 01:30 daily |
| `qsrsoft-forms-pull.mjs` | `qsrsoft-forms-pull` | files `public/forms/*.json` (no table) | on demand |
| `qsrsoft-menu-items-pull.mjs` | `qsrsoft-menu-items-pull` | `qsr_menu_items` | Sundays 11:30 |
| `qsrsoft-menu-item-activity-pull.mjs` | `qsrsoft-menu-item-activity-pull` | `qsr_menu_item_activity` | 10:50 daily |
| `qsrsoft-menu-item-recipe-pull.mjs` | `qsrsoft-menu-item-recipe-pull` | `qsr_menu_item_recipe` | 11:10 daily |
| `qsrsoft-menu-price-comparison-pull.mjs` | `qsrsoft-menu-price-comparison-pull` | `qsr_menu_price_comparison` | 12:30 daily |
| `qsrsoft-product-outage-pull.mjs` | `qsrsoft-product-outage-pull` | `qsr_product_outage` | 11:20 daily |
| `qsrsoft-store-controls-pull.mjs` | `qsrsoft-store-controls-pull` | `qsr_store_controls` | Mondays 13:00 |
| `qsrsoft-store-settings-pull.mjs` | `qsrsoft-store-settings-pull` | `qsr_store_settings` | Mondays 13:15 |
| `qsrsoft-kb-pull.mjs` | `qsrsoft-kb-pull` | `qsrsoft_kb` | Mondays 12:15 |
| `qsrsoft-backfill-driver.mjs` | `qsrsoft-backfill` | `qsrsoft_backfill_cursor` (drives dar/ops/ebos in chunks) | 12:00 daily |
| `qsrsoft-explore.mjs` | none | none (one-shot field discovery, ran by hand) | n/a |
| `qsrsoft-event-details-probe.mjs`, `qsrsoft-store-transition-probe.mjs`, `qsrsoft-security-events-new-fields-probe-2026-11-08.mjs`, `probe-security-token-identity.mjs`, `probe-crew-review-confidential-access.mjs` | one workflow each (`...-probe`) | none (read-only one-off probes; their findings are in `memory/`) | on demand |

## How to restore (everything, or one pull)

Do this only after the owner has decided the QSRSoft relationship allows it. The three order-of-operations
traps are marked.

1. **Read `memory/finding-qsrsoft-security-notice-2026-11-16.md` first.** Restoring any login pull
   re-creates the exact behavior QSRSoft's letter names. A softer option is to restore one report at a
   time, or to ask QSRSoft to add the report to the MCP server (only two report types are exposed today).
2. **Branch from current `main`.** Do not restore by checking out old commits; the app has moved on.
   Last `main` commit with every schedule still live (before the 2026-11-16 pause merge):
   `7cdf1e9c0f9b12823df5cf152c3a4d6b13b007a0`. Last `main` commit with every workflow, script and
   in-app trigger still in place (before the off-switch, PR #2551): `0185282e3ebb9bdfa36020e9e5f8deac0c1bf301`.
   Use these only to diff against, not to branch from.
3. **Move the files back** with `git mv`, so history follows. From the repo root:
   ```
   git mv archive/qsrsoft-login-pulls/workflows/<name>.yml .github/workflows/
   git mv archive/qsrsoft-login-pulls/scripts/<name>.mjs scripts/
   git mv archive/qsrsoft-login-pulls/scripts/lib/<name>.mjs scripts/lib/
   git mv archive/qsrsoft-login-pulls/src/__tests__/<name>.test.js src/__tests__/
   ```
   A pull needs its workflow, its script, `scripts/lib/qsrsoft-auth.mjs` (and `ebos-auth.mjs` for the
   eBOS-host pulls: onhand, variance, ebos line items, inventory-history, inventory-summary,
   menu-items, menu-item-activity, menu-item-recipe, store-controls, store-settings), plus the shared
   libs it lists in its imports. To restore everything, move all four sub-folders.
   `qsrsoft-onhand-pull.mjs` and `qsrsoft-employee-roster-pull.mjs` import from the two live shared
   files named above, and the live files stay where they are; nothing else needs touching.
4. **Re-add the secrets** (GitHub repo secrets). Every archived workflow reads some of these:
   `QSRSOFT_USERNAME`, `QSRSOFT_PASSWORD` (all of them), `QSRSOFT_TOKEN` (about 20 workflows, a legacy
   one-hour token that is stale almost all day by design; the scripts mint a fresh one with
   `getFreshToken()`, so it is only a fallback value), `QSRSOFT_COGNITO_TOKEN`, `QSRSOFT_EBOS_TOKEN`
   (eBOS static fallback), `QSRSOFT_FORMS_TOKEN` (forms-pull). `VITE_SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` are already present. The three the owner named
   (`QSRSOFT_USERNAME`, `QSRSOFT_PASSWORD`, `QSRSOFT_TOKEN`) are enough for almost every pull. **Do not
   rotate `QSRSOFT_TOKEN` as a fix for anything.** It cannot work as a stored secret.
5. **Re-enable each moved workflow.** They were disabled through the GitHub API, which survives a file
   move. In the repo's Actions tab open the workflow and choose Enable, or
   `gh api -X PUT repos/<owner>/<repo>/actions/workflows/<file>.yml/enable`. A disabled workflow shows a
   banner and refuses `workflow_dispatch`.
6. **Uncomment the `schedule:` block** in each workflow you want on a timer (the cron lines are
   preserved as comments), and delete the "SCHEDULE PAUSED 2026-11-16" banner above it.
7. **Watch it** (the standing "Adding a new automated pull" rule): add the workflow's exact `name:` to
   the `workflows:` list in `.github/workflows/sync-failure-watch.yml`.
   `src/__tests__/sync-failure-watch.test.js` fails if a scheduled workflow is unwatched.
8. **Put the registry entries back.** In `scripts/lib/scheduled-pull-registry.mjs` add the entry for
   each stream you restored (lines below), and in `src/engine/stream-freshness.js` remove
   `paused: true, retired: QSR_RETIRED_ON, pausedReason: QSR_RETIRED_REASON` from that stream's
   `STREAMS` entry. The watchdog skips anything still flagged `paused`, and
   `src/__tests__/scheduled-pull-registry.test.js` enforces that retired streams have no registry entry
   and live ones do. Original registry lines (`table`, `dateCol`, `workflowFile`):
   ```
   dar:         { table: 'qsr_daily_activity_rollup', dateCol: 'dt',   workflowFile: 'qsrsoft-dar-pull.yml' }
   pmix:        { table: 'qsr_product_mix',           dateCol: 'date', workflowFile: 'qsrsoft-pmix-pull.yml' }
   fob:         { table: 'qsr_fob',                   dateCol: 'date', workflowFile: 'qsrsoft-pull.yml' }
   opsCash:     { table: 'qsr_cash_sheet',            dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml' }
   opsLabor:    { table: 'qsr_labor_summary',         dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml' }
   opsService:  { table: 'qsr_service_stats',         dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml' }
   opsSalesMix: { table: 'qsr_sales_mix',             dateCol: 'dt',   workflowFile: 'qsrsoft-ops-pull.yml' }
   inventorySummary: { table: 'qsr_inventory_summary', dateCol: 'updated_at', workflowFile: 'qsrsoft-inventory-summary-pull.yml' }
   onHand:   { table: 'qsr_onhand',        dateCol: 'updated_at', workflowFile: 'qsrsoft-onhand-pull.yml' }
   variance: { table: 'qsr_variance_stat', dateCol: 'updated_at', workflowFile: 'qsrsoft-variance-pull.yml' }
   ebos:              { table: 'qsr_ebos_daily',       dateCol: 'date',         workflowFile: 'qsrsoft-ebos-pull.yml' }
   rosterStats:       { table: 'roster_statistics',    dateCol: 'period_month', workflowFile: 'qsrsoft-roster-stats-pull.yml' }
   rosterRoleCounts:  { table: 'roster_role_counts',   dateCol: 'period_month', workflowFile: 'qsrsoft-employee-roster-pull.yml' }
   turnover:          { table: 'turnover_monthly',     dateCol: 'period_month', workflowFile: 'qsrsoft-turnover-pull.yml' }
   digitalApp:        { table: 'digital_app_monthly',  dateCol: 'period_month', workflowFile: 'qsrsoft-digital-app-pull.yml' }
   mcdelivery:        { table: 'mcdelivery_monthly',   dateCol: 'period_month', workflowFile: 'qsrsoft-mcdelivery-pull.yml' }
   shiftManager:      { table: 'shift_manager_monthly',dateCol: 'period_month', workflowFile: 'qsrsoft-shift-manager-pull.yml' }
   qsrSalesQtrHour: { table: 'qsr_sales_quarter_hour', dateCol: 'dt', workflowFile: 'qsrsoft-sales-quarter-hour-pull.yml' }
   securityEvents: { table: 'qsr_security_events', dateCol: 'event_dt', workflowFile: 'qsrsoft-security-events-pull.yml' }
   ```
   Also in `src/engine/pull-catalog.js`, move a restored workflow out of `COMPLIANCE_PAUSED_WORKFLOWS`
   (the display list of retired names) and, if you want the cadence panel to control it, add a catalog
   entry.
9. **Undo the PR #2551 off-switch** (v6.218) for the pulls you restored:
   - `supabase/functions/trigger-dar-sync/index.ts`: put the `dar`, `ebos`, `fob`, `ops`, `secevents`,
     `forms` entries back in `WORKFLOWS` (originals are in `git show 0185282e:supabase/functions/trigger-dar-sync/index.ts`),
     remove the hard deny on the six QSRSoft workflow files, restore the `dar` default, then redeploy the
     Edge Function (`supabase functions deploy trigger-dar-sync`, check the project's CLAUDE.md for flags).
   - `src/views/analytics.js`: the four Data Manager Sync buttons are permanently disabled through
     `DISABLED_SYNC_MSG`; undo that map for the restored streams.
   - `src/views/forms-print.js`: the Forms "Request pull" button was removed; restore from `git show 0185282e:src/views/forms-print.js`.
   - `src/views/stream-health.js`: re-add the restored stream's key to `DISPATCH_WF`.
10. **Check nothing else dispatches them in a loop.** The 2026-11-16 pause was incomplete for hours
    because `pg_cron` jobs in Supabase were calling `workflow_dispatch` on the DAR and Ops pulls every
    15 minutes (`supabase/schema-external-heartbeat-pgcron-2026-11-11.sql`). If you restore a workflow,
    decide deliberately whether any such heartbeat should exist. In the other direction, after this
    archive, confirm `select jobname from cron.job` has no job that still dispatches an archived
    workflow (a dispatch of a missing workflow file returns 404 every tick).
11. **Run the checks:** `npx vitest run`, `npm run build`, `node scripts/check-bundle-budget.mjs`.
    Then dispatch **one** restored workflow by hand with a one-day window and read its log before
    scheduling anything. Never run these scripts from a developer machine against production.

## Things that will surprise you (details are in the memory record)

- QSRSoft's reporting token is a Cognito ID token with a one-hour life. A stored secret is useless
  almost all day. `scripts/lib/qsrsoft-auth.mjs`'s `getFreshToken()` mints one per run from the
  username and password (direct `USER_PASSWORD_AUTH`, no client secret) and re-mints near expiry.
- Some hosts will not accept a bare token. The DAR API (`api.reports.myqsrsoft.com`) needs a browser
  session: run the fetch inside Playwright with `page.evaluate()`, one `evaluate()` per date (a single
  evaluate with an internal date loop hangs with no output), pass `X-Auth-Token` explicitly, and do not
  use `credentials: 'include'`. The register-audit endpoint needs a real logged-in browser token; the
  directly minted one gets a 401 there by design.
- eBOS (`prod.ebos.qsrsoft.com`) is its own token ladder: exchange a Cognito token at
  `api.sso.myqsrsoft.com/token/ebosByOrg`. Building an eBOS pull on the reporting ladder fails in a way
  that looks like a permissions problem.
- The business day is 4:00 am to 4:00 am. DAR `hour_slot` runs 05:00 to 28:00. Check 24 slots per
  store-day before trusting a day, and know that an in-progress day is zero-filled, not short.
- `loc` is a zero-padded seven-character store number in the tables and unpadded in most UI code.
- PII allow-lists are not optional: never request `ssn`; the employee roster and punch endpoints expose
  far more than Meridian may store. `assertNoDeniedSelectCols()` in those scripts enforces it at import.
- Data depth is not a limiter. Every pull honours a start/end date override and was backfilled; see the
  memory record for how far back each set goes and the retention probe (DAR and Operations Report reach
  past September 2019; eBOS depends on each store's own activation date).

## Verify this archive is still inert

```
grep -rn "archive/qsrsoft-login-pulls" .github/workflows     # should print nothing
git ls-files archive | wc -l                                  # 99 files
```
