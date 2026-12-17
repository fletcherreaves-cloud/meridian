---
name: finding-qsrsoft-rewire-dar-ops-gaps-2026-12-17
description: "QSRSoft re-wire 2 and 3 (DAR and Operations Report API tables frozen 2026-11-17): field-by-field coverage by current source for Dec 1-16, Nov 1-16 match rates against the frozen tables, 6 wiring gaps fixed (v6.232), and the gaps that still need Fletcher's exports or a decision"
metadata:
  node_type: memory
  type: finding
---

# QSRSoft re-wire 2 (DAR) and 3 (Operations Report API): measured coverage and wiring gaps, 2026-12-17

Cards req-1797520000002 and req-1797520000003. Frozen tables: `qsr_daily_activity`, `qsr_daily_activity_rollup`,
`qsr_cash_sheet`, `qsr_labor_summary`, `qsr_service_stats`, `qsr_sales_mix`, `qsr_peaks_sales`. Rules honoured: new
sources only MCP, Fletcher's uploads, LifeLenz; nothing archived restored; nothing live switched before a side-by-side
number existed. The 2026-12-14 sweep (`finding-dar-pause-fallback-wiring-sweep-2026-12-14.md`) already wired every
`qsr_daily_activity` reader through `withDarAutoFallback`; this pass re-measured that and went after the Operations
Report side and the places the earlier pass did not reach.

## How it was measured (credential and observation)

- Credential: `SUPABASE_SERVICE_ROLE_KEY` (sb_secret key) through PostgREST with `apikey` + `Authorization: Bearer`,
  read-only. Calibration: `Prefer: count=exact` + `Range: 0-0` returned real counts on all 18 tables touched
  (e.g. `qsr_daily_activity` 0-0/1,604,592; `ctrl_rows` 0-0/42,767; `ops_sales_daily` 0-0/1,257), so empty results below
  are real, not a denied read.
- App-side numbers came from running the REAL loaders (`loadQsrActSummary`, `loadOps*`, `loadCtrlRows`, `loadOpsSalesDaily`,
  `loadQsrMcp*`, `loadLifeLenzDar`, `loadDarManual`) and the REAL `metricSeriesWithSource` resolver over every one of the 111
  `METRIC_SOURCES` keys, with the service-role key substituted for the anon key in that one process (vitest with
  `MERIDIAN_LIVE_TESTS=1`). 27 active stores x 16 days = 432 store-days for Dec 1-16. Nov 1-16 compare: frozen source
  against each other source on the store-days both carry, within 1% (or 0.0005 for fractions).
- Trap found: a `mode:'any'` chain reports a **fake zero** as covered. After 2026-11-17 the raw DAR legs
  (`dtUntilServeUs`, `dtTransCnt`, `fcTransCnt`, `kvstTransCnt`, `actHrsGuard`, ...) resolve 448 of 448 cells in Dec, every
  one a 0 (measured: nonzero = 0). Counting "has a value" overstates Dec coverage; the table below counts real values.
- `node scripts/gen-loader-emits.mjs --write` on current main is NOT safe to run: it clobbered the `opsCashRows` EMITS
  list to `['date','loc','timeSlice']` and injected `message`/`plain` noise into five others, failing
  `metric-chains.test.js`. Reverted; not part of this PR. Worth its own fix.

## Coverage table, Dec 1-16 (store-days of 432), by frozen-table field

"Source" = what supplies it today. Match = Nov 1-16 store-days where the frozen table and the replacement both exist.

### DAR (`qsr_daily_activity_rollup` / hourly)

| Field (metric key) | Dec 1-16 | Current source | Nov 1-16 match vs frozen | Status |
|---|---|---|---|---|
| product_sales (`sales`) | 432 | `loadQsrActSummary` tail: `dar_rows` (owner's upload) / LifeLenz DAR by store-day | `ops_sales_daily` 100.0% (n=427); `dar_rows` daily 97.5% (n=157); hourly `dar_rows` vs hourly DAR **135 of 135 store-days exact to the dollar**; LifeLenz 96.3% (n=27) | covered |
| transactions (`gc`) | 432 | same tail; Glimpse email | Glimpse 99.3% (n=426); `ops_sales_daily` 100.0% (n=427); `dar_rows` 97.5% (n=157); LifeLenz only 7.4% (different basis, known) | covered |
| OEPE w/o parked (`oepe`) | 432 | Glimpse email 405, MCP 27 | MCP vs DAR 99.5% (n=182); Glimpse 99.3% (n=423) | covered |
| KVS time (`kvst`) | 432 | MCP `kvs_time_per_tran` | MCP vs DAR 97.3% (n=183); vs `qsr_service_stats` 100% | covered |
| R2P (`r2p`) | 432 | MCP `r2p` | MCP vs DAR 97.8% (n=183) | covered |
| DT parked % (`park`) | 407 -> 432 after this PR | MCP `dt_pct_pull_forward` (added to chain), manual `ops_rows` | MCP vs `qsr_service_stats` 100.0% (n=182) | covered (was partial) |
| KVS healthy use (`kvsHealthy`) | 407 -> 432 after this PR | MCP `healthy_use_pct` (added), manual `ops_rows` | 100.0% (n=176) | covered (was partial) |
| actual_punched_hours (`actHrs`) | 432 | `ctrl_rows` 219, LifeLenz DAR 213 | LifeLenz 96.4% (n=28); `ctrl_rows` only 54.9% (different basis) | covered, basis differs |
| TPPH (`tpph`) | 432 | `ctrl_rows` 407, derived 25 | DAR vs `ctrl_rows` 96.5% (n=423) | covered |
| total_needed_hours / Act vs Need (`actVsNeed`) | 422 | `ctrl_rows.act_vs_need` (Controls-report basis) | DAR vs `ctrl_rows` 49.4% (n=443): **different need basis**, medians 1.96 vs 6.42 h/day | partial: Controls basis only, QSRSoft DAR need not reproducible |
| raw legs: dt_*/fc_*/mfy_*/healthy/unhealthy counts, hourly per-station seconds | 0 real values | none; `dar_rows` has hourly OEPE/R2P/CTP finished averages only, LifeLenz has three pre-averaged service times | n/a | not covered at hourly station grain (daily finished values covered by MCP) |
| proj_sales_dollars / proj_total_transactions (`projSales`, `projGC`) | 0 | none identical; see decision 1 | n/a | not covered |
| ly_product_sales / ly_transactions | n/a | 2025 rollup rows are history, still valid (`qsrActLyRows`); `ops_sales_daily` also carries `*_ly` (97.2% vs `qsr_sales_mix` LY, n=433) | | covered |

### Operations Report API tables

| Frozen table / field | Dec 1-16 | Current source | Nov 1-16 match vs frozen | Status |
|---|---|---|---|---|
| cash_sheet: discount $/qty/% | 422 | `ctrl_rows` (ops_report handler, daily) | 100.0% (n=433) | covered |
| cash_sheet: promo $/qty/% | 422 | Glimpse 405 + `ctrl_rows` | 99.3-100% | covered |
| cash_sheet: T-Red A/B % and counts | 422 | `ctrl_rows` | 99.1-100% (n=427-433) | covered |
| cash_sheet: **T-Red $ (treds_*_amt)** | **0** | none (`ctrl_rows` has no T-Red $ column) | n/a | **not covered** |
| cash_sheet: cash over/short $ and % | 422 | `ctrl_rows` (settled-first per 2026-12-15 ruling), emailed Cash/Glimpse snapshots | `ctrl_rows` 99.8% (n=427-433); emailed 92.0-93.3% (known early snapshot) | covered |
| cash_sheet: cash and cashless refunds $/qty | 422 | Cash email 405 + `ctrl_rows` | 99.5-100% | covered |
| cash_sheet: POS over/overring $/qty | 422 | Glimpse 405 + `ctrl_rows` | 99.1-100% | covered |
| cash_sheet: drawer opens | 422 | `ctrl_rows` | 100.0% | covered |
| cash_sheet: net_sales_amt | 432 via `ops_sales_daily.all_net_sales` | `ops_sales_daily` | 100.0% (n=433) | covered (chain `netSalesAmt` itself still opsCashRows-only; dependants use `cashSalesBase`/`checkSalesBase`) |
| cash_sheet: emp/mgr meal $ | 337 / 389 | `ctrl_rows` | not compared (zero days legitimate) | partial |
| cash_sheet: coupon A-E qty, petty cash reimbursement, billable sales, manual refund/overring | n/a | `ctrl_rows` has petty/manual refund; others nothing | | no reader in `src/` for coupons/billable; petty/manual covered |
| labor_summary: over_time hours / $ | 422 | `ctrl_rows` | 95.7% / 98.9% (n=443) | covered |
| labor_summary: crew_labor_hours | 407 | `ctrl_rows.crew_hrs` | 96.5% (n=428) | covered |
| labor_summary: crew_labor_dollars | 0 direct | derive: `ctrl.labor_pct` x `ops_sales_daily.product_sales` or `ctrl.avg_rate` x `ctrl.crew_hrs` | 96.0% (n=426) / 95.8% (n=428) within 1%, median error 0.01% / 0.02% | partial: derivation, no direct field |
| labor_summary: gross_dollars, salaried_manager hours/$, total_hours | salaried hrs 186 | `ctrl_rows.salary_mgr_hrs` | not compared | partial; `salaried-coverage.js` has no live consumer |
| service_stats: OEPE (both bases), CTP, R2P, DT total/line/win1/win2/order, beverage run time, KVS time, healthy %, parked trans, % pull forward | 432 | MCP `qsr_mcp_service_time_stats` (993 rows, Nov 10 - Dec 16) | **100.0% on 14 of 14 fields, n=161-183** | covered, exact |
| service_stats: ly_* | none | none | | not covered (only `qsrActLyRows` 2025 history) |
| sales_mix: DT/breakfast/mobile/kiosk/delivery/eat-in $ and qty, net sales, product sales, gross qty (= STW GC) | 432 | `ops_sales_daily` | **100.0% on 10 of 10 fields, n=433**; LY 97.0-97.2% | covered, exact |
| sales_mix mix % (`dtMixPct`, bf, mop, kiosk, deliv) chains | 405 | emailed Sales Ledger only | | partial: lag of one day; `ops_sales_daily` could close it (see gaps) |
| peaks_sales (3 Peaks by channel) | n/a | **no reader in `src/`**: dropped from the eager load in #345, only `stream-freshness.js` and `daypart-peaks.js` labels mention it. The live Peaks consumers read the manual `peaks_rows` upload. | | nothing to re-wire |

## Wiring gaps fixed in this PR (v6.232)

1. **At A Glance Controls fields** (`src/views/at-a-glance.js`, `ctrlAuto`). `mergeFresh(ctrlAuto, ctrlRows)` is whole-row, and
   `ctrlAuto` has an entry for every day with a DAR or Glimpse row, so every `ctrlRows` field except the T-Red/cash ones
   (patched 2026-12-14) was discarded. Measured Dec 1-16 in `ctrl_rows`, all 147 of 147 OT store-days (1,804.5 h, $36,541)
   under a day with a Glimpse/Cash row; same story for drawer opens (397 of 398), meals (335 of 337, 387 of 389), actual
   hours (405 of 407), promo count (405 of 407). Tile read "OT Hours 0.0h" in green. Fix: gap-only field backfill from
   `ctrlRows` into `ctrlAuto`. Test: `dispatch-ctrl-auto-field-backfill-2026-12-17.test.js` (renders `AtAGlance`; red before).
2. **At A Glance Digital Sales** layers `ops_sales_daily` after the Ledger and the frozen Sales Mix. Test:
   `dispatch-aag-digital-ops-sales-2026-12-17.test.js` (red before).
3. **EOM Supervisor** (`src/views/eom-supervisor.js`). OT hours/$ came from `opsLaborRows` alone: November summed Nov 1-17 as the
   month, December read blank. Punched Labor % = frozen 17 days of crew $ over a 30-day FOB sales snapshot, and Cash +/- = 17
   days, both presented as the month. Fix: OT via the per-day `otHrs`/`otDollar` chains; frozen month totals used only when
   they cover at least 95% of the closed month. Test: `dispatch-eom-supervisor-frozen-ops-partial-month-2026-12-17.test.js`.
4. **`park` and `kvsHealthy` chains** gain the MCP leg (`dtPctPullForward`, `healthyUsePct`). `service-effective.js` already
   read it for park; the shared chains did not. Test: `dispatch-mcp-park-kvs-healthy-chains-2026-12-17.test.js`.
5. **Launch Planner comparable history** (`loadDailySalesForStore`, `loadHourlySalesForStore`): fills the tail after the newest
   DAR day through LifeLenz DAR then `dar_rows`, one store only. Test: `dispatch-store-history-dar-tail-2026-12-17.test.js`.
6. **SAGE `query_labor_summary`** (`supabase/functions/sage-chat`): returned "No labor summary data" for any window after
   2026-11-17 although `ctrl_rows` has OT and Act vs Need. Now fills the missing store-days from `ctrl_rows` and names it in
   the note. Helper + tests in `sage-labor-summary-agg.test.js`. **Edge function NOT redeployed**: deploy is the owner's call.

## Remaining gaps and decisions for Fletcher

1. **QSRSoft projections (`proj_sales_dollars`, `proj_total_transactions`): 0 of 432.** The 2026-12-14 note said nothing else
   carries a forecast. Measured now: LifeLenz's own schedule forecast (`lifelenz_schedule.fcst_sales` / `fcst_tcs`, 448 rows
   for Dec 1-16, through Dec 31) equals QSRSoft's projection to within 0.1% on **87.1% of 435 store-days** (Nov 1-16, service
   role) and within 5% on 89.4%. It differs on seven stores: 31357 Pauls Valley on all 16 days (LifeLenz 13% lower), 10034
   on 9 days (+11%), 37566 on 8 (-14%), 38609 on 6 (+9%), 43380 on 3 (-18%), 6838 on 1, 44689 on 3. Not wired: it is a
   different forecast for those stores, so it is a decision, not a wiring fix. If approved it is two source entries on
   `projSales`/`projGC` plus the `projections.js` direct read.
2. **T-Red dollars** (`tRedAAmt`, `tRedBAmt`, `qsr_cash_sheet.treds_*_amt`): no source. `ctrl_rows` carries counts and %, not
   dollars. Needs the dollar column added to what Fletcher exports from the Operations Report Controls sheet, or accept
   counts/% only. Consumers: the `tRedAAmt`/`tRedBAmt` metric chains (opsCashRows-only).
3. **QSRSoft's own "needed hours" basis** (DAR `total_needed_hours`): not reproducible; the Controls-sheet Act vs Need is a
   different basis (medians 1.96 vs 6.42 h/day). Tiles now show the Controls basis. Nothing to fetch.
4. **Hourly station seconds** (dt/fc/mfy legs per hour, healthy/unhealthy per hour): `dar_rows` and LifeLenz carry finished
   averages only. MCP exposes daily, not hourly. Daily values are covered; hourly KVS/DT-by-hour needs a new MCP report
   field or an hourly export.
5. **Service-stats and sales-mix LY columns** (`ly_*`): frozen. `ops_sales_daily` carries sales LY (97.0-97.2% match); service
   LY has no source.
6. **Crew labor dollars**: derivation only (96% within 1%, median error 0.01-0.02%). A direct `crew_labor_dollars` column on
   the Controls export would make it exact.
7. **Mix % chains** (`dtMixPct`, `bfMixPct`, `mopMixPct`, `kioskMixPct`, `delivMixPct`) are Ledger-only (405 of 432). The
   Ledger lags a day; `ops_sales_daily` would close it but needs a derive entry per channel (dollars over net sales). Not done.
8. **`tolerance-status.js` Act vs Need** reads the dead manual `laborRows` and QSRSoft DAR need; `ctrl_rows.act_vs_need` exists
   but is a different basis, so it is a judgment call on the target's basis, left alone.
9. `qsr_sales_quarter_hour` (Record Hour, Launch Planner 15-minute breakdown): frozen, no replacement named.

## Not touched, on purpose

`scripts/` batch jobs that read the frozen tables (`compute-hourly-projection-accuracy.mjs`, `forecast-rolling-capture.mjs`,
`security-rules-run.mjs`) were not swept, same scope line as 2026-12-14. No data-health "paused" labels were changed: the
stream-freshness surfaces are supposed to show the freeze honestly.

## Follow-up (same day, owner answered the three calls) -- PR stacked on #2568

1. **Projections: LifeLenz forecast wired.** `projSales`/`projGC` chains now fall to `schedRows.fcstSales`/`fcstTCs` when QSRSoft has
   no projection for the day (QSRSoft's wins any day it has one). The Projection Workspace baseline column reads the same chain
   (QSRSoft's value per store-day where `qsr_daily_activity` has one, the chain otherwise) and is labelled "LifeLenz Forecast";
   Pace-to-forecast on the above-store one-pager, the shift scoreboard pace rows and the two Signals registry labels say
   "LifeLenz forecast". **The seven divergent stores** (LifeLenz vs QSRSoft sales projection, Nov 1-16, service role): 31357 Pauls
   Valley differs on all 16 days (LifeLenz about 13% lower), 10034 on 9 days (+11%), 37566 on 8 (-14%), 38609 on 6 (+9%),
   43380 on 3 (-18%), 44689 on 3 (-27%), 6838 on 1 (+10%). For those stores the baseline after Nov 17 is a different number than
   QSRSoft's would have been. Not changed: hourly tracking-to-plan (`tracking-to-plan.js`) reads hourly `proj_sales_dollars`
   from `darRows`; LifeLenz's forecast is daily only, so that hourly view still has no projection after Nov 17.
2. **T-Red dollars: they were on the Operations Report all along.** The Controls sheet (two-row header) has `T-Red Before Amt`,
   `T-Red After Amt` (and Avg columns); `parseCtrlData` never read them. Now parsed (`tRedAAmt`, `tRedBAmt`, null when the sheet has
   no such column), mapped by the `ops_report` handler (`mapCtrlRows`) and the client save, stored in `ctrl_rows.t_red_a_amt` /
   `t_red_b_amt`, loaded by `loadCtrlRows`, and the `tRedAAmt`/`tRedBAmt` chains read `ctrlRows` after `opsCashRows`.
   Check against the frozen cash sheet, Nov 1-15, n=405 store-days: **100.0% within 0.1%** for both After and Before.
3. **Exact crew labor dollars: the sheet has it.** Column `Punched Labor $` (the Controls sheet's own punched/crew labor dollars)
   parsed as `crewLaborDollar` -> `ctrl_rows.crew_labor_dollars` -> `laborDollarRaw` chain (after `opsLaborRows`). Check against
   `qsr_labor_summary.crew_labor_dollars`, Nov 1-15, n=401: 93.3% within 0.1%, 96.0% within 1% (the rest are days whose punches were
   corrected after the frozen pull ran; the Operations Report values are the later, settled ones). The derivation stays as the
   fallback for any day the column is null. No new column needed from Fletcher.
4. **DDL run live** (Management API, project ref from `SUPABASE_PROJECT_REF`, token `SUPABASE_ACCESS_TOKEN`), file
   `supabase/schema-ctrl-rows-tred-dollars-crew-labor-2026-12-17.sql`: three `alter table public.ctrl_rows add column if not exists`
   (`t_red_a_amt`, `t_red_b_amt`, `crew_labor_dollars`, all `numeric`, nullable, no default). Verified with `information_schema.columns`
   (3 rows, numeric, nullable, no default) and a service-role PostgREST select of the three columns (HTTP 206, `content-range: 0-0/42767`).
5. **Backfill** (`scripts/backfill-ctrl-rows-tred-crew-dollars.mjs`, service-role key `SUPABASE_SERVICE_ROLE_KEY`): re-parsed the stored
   Operations Report workbooks (bucket `reports`, 22 in `pending_reports`: 18 readable, 4 missing from storage, 17 daily with the
   columns, 1 period-summary skipped), wrote only the three columns onto existing `ctrl_rows` rows: **1,242 rows updated, 28 stores,
   2026-11-01 .. 2026-12-16** (1,267 store-days parsed; 25 had no existing `ctrl_rows` row and were not created). After: 1,242 of
   1,257 `ctrl_rows` rows in Nov 1 - Dec 16 carry all three; Dec has 407 of 422. Rows before Nov 1 are not covered: the stored workbooks
   start at the June monthly summaries (skipped) and the 4 older daily workbooks are missing from storage.
6. Startup cost: no new load. `loadCtrlRows` already selects `*` (three numbers added per row); the Digital Sales mapping is cached per
   source array (WeakMap), so At A Glance no longer re-maps `opsSalesRows` on every `ds` change.
7. **Newest report wins (added after the follow-up).** Fletcher: later punch corrections arrive on later Operations Report uploads, so
   the newest report must win. `ctrl_rows.report_asof_date` (date, nullable; DDL run live and verified in `information_schema`) records the
   report date per row (handler: the report's `uploaded_at` date; client save: the upload date). The `ops_report` handler, `saveCtrlRows`
   and the backfill skip an incoming row whose date is OLDER than the stored one (same date overwrites; a stored NULL never blocks) via
   `src/engine/report-asof.js`. A null in a newer report omits the key (never writes NULL), and bulk upserts are split per key set so a
   row without a column is not batched beside rows that carry it. Backfill re-run stamped 1,267 rows (Nov 1 - Dec 16); 15 older rows keep
   a NULL stamp. Not covered: the other tables the handler writes (`ops_rows`, `ops_sales_daily`) still overwrite plainly.
8. **Newest report wins extended to `ops_rows` and `ops_sales_daily`.** Same `report_asof_date` column (DDL run live, verified in
   `information_schema.columns`: date, nullable, no default, on all three tables), same shared helper (`newestReportRows` in
   `src/engine/report-asof.js`), same rules, in the `ops_report` handler and in the client `saveOpsRows` / `saveOpsSalesRows`. Nulls are
   omitted (never written) and bulk upserts are split per key set. Stamped from the stored workbooks with
   `scripts/backfill-ops-report-asof.mjs` (service role; stamps only NULL rows that already exist, values untouched): `ops_rows` 1,228,
   `ops_sales_daily` 1,257, `ctrl_rows` 0 more. Older `ops_rows` history (about 41,000 rows before Nov 1) stays NULL: no stored workbook
   covers it, and a NULL never blocks a write.
